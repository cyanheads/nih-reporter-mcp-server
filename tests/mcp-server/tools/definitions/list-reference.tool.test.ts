/**
 * @fileoverview The reference tool on both surfaces: every topic, the filter, paging, and the count above its
 * cap with the clamp on and off. What the bundled tables hold is tested in `tests/data`.
 * @module tests/mcp-server/tools/definitions/list-reference.tool.test
 */

import type { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import type { ToolGates } from '@/config/server-config.js';
import { buildListReferenceTool } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { NO_FILTERS } from '@/mcp-server/tools/project-filters.js';
import { parseProjectId } from '@/mcp-server/tools/project-id.js';
import { resolveCodes } from '@/services/codes/code-resolver.js';
import { openCall } from '../../../helpers/calls.js';
import { useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import { cellsOf, readBack } from '../../../helpers/markdown.js';

useFakeClock();
const nih = useFakeNih();

afterEach(() => {
  expect(nih.requests).toEqual([]);
});

const gates: ToolGates = { canvasEnabled: true, clampLimits: true, dataframeDropEnabled: false };
const clamping = buildListReferenceTool(gates);
const strict = buildListReferenceTool({ ...gates, clampLimits: false });
const withoutCanvas = buildListReferenceTool({ ...gates, canvasEnabled: false });

type Tool = typeof clamping;
type Input = z.input<Tool['input']>;
type Output = z.output<Tool['output']> & {
  clamped: { applied: number; input: string; requested: number }[];
  notice?: string;
};

/** Each code topic and how many entries it lists. */
const CODE_TOPICS = [
  { topic: 'ics', total: 54 },
  { topic: 'agencies', total: 8 },
  { topic: 'activity_codes', total: 395 },
  { topic: 'award_types', total: 11 },
  { topic: 'funding_mechanisms', total: 12 },
  { topic: 'spending_categories', total: 349 },
  { topic: 'organization_types', total: 80 },
  { topic: 'departments', total: 46 },
  { topic: 'states', total: 56 },
  { topic: 'countries', total: 201 },
] as const;
const TEXT_TOPICS = ['text_search', 'identifiers', 'amounts', 'limits'] as const;

/** One successful call, as a client that reads either surface gets it. */
async function look(input: Input, tool: Tool = clamping): Promise<{ data: Output; text: string }> {
  const result = await runToolContract(tool, input);
  expect(result.isError).toBeFalsy();
  const text = result.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
  return { data: result.structuredContent as Output, text };
}

const codesOf = ({ data }: { data: Output }) => data.entries.map(({ code }) => code);

/** The rows of the one table in `markdown`, each keyed by the table's headings. */
function tableIn(markdown: string): Record<string, string>[] {
  const [head = '', , ...rows] = markdown.split('\n').filter((line) => line.startsWith('|'));
  const headings = cellsOf(head);
  return rows.map((row) => {
    const cells = cellsOf(row).map(readBack);
    expect(cells).toHaveLength(headings.length);
    return Object.fromEntries(headings.map((heading, index) => [heading, cells[index] ?? '']));
  });
}

const refusedByEither = [
  { name: 'refuses an unknown topic', input: { topic: 'budget' as 'ics' } },
  { name: 'refuses a negative offset', input: { topic: 'ics' as const, offset: -1 } },
  { name: 'refuses a limit of zero', input: { topic: 'ics' as const, limit: 0 } },
  { name: 'refuses half an entry', input: { topic: 'ics' as const, limit: 2.5 } },
].map((refusal) => ({ ...refusal, code: JsonRpcErrorCode.InvalidParams }));

describe('with the clamp on', () => {
  toolContractSuite(clamping, {
    success: [
      ...CODE_TOPICS.map(({ topic, total }) => ({
        name: `lists ${topic}`,
        input: { topic, limit: 500 },
        expected: { topic, total, next_offset: null, text: null },
      })),
      ...TEXT_TOPICS.map((topic) => ({
        name: `explains ${topic}`,
        input: { topic },
        expected: { topic, entries: [], total: 0, next_offset: null },
      })),
      {
        name: 'serves a limit above the cap at the cap',
        input: { topic: 'spending_categories', limit: 1e20 },
        expected: { total: 349, next_offset: null },
        assert: ({ content, structuredContent }) => {
          expect(structuredContent).toMatchObject({
            clamped: [{ input: 'limit', requested: 1e20, applied: 500 }],
          });
          expect(JSON.stringify(content)).toContain(
            'limit: 100000000000000000000 requested, 500 applied',
          );
        },
      },
    ],
    errors: refusedByEither,
  });
});

describe('with the clamp off', () => {
  toolContractSuite(strict, {
    success: [
      {
        name: 'serves a limit at the cap',
        input: { topic: 'spending_categories', limit: 500 },
        expected: { total: 349 },
        assert: ({ structuredContent }) => {
          expect(structuredContent).toMatchObject({ clamped: [] });
        },
      },
    ],
    errors: [
      ...refusedByEither,
      {
        name: 'refuses a limit above the cap',
        input: { topic: 'spending_categories', limit: 501 },
        code: JsonRpcErrorCode.InvalidParams,
      },
    ],
  });
});

describe('the definition', () => {
  it('is closed to the world, read-only, and declares the malformed filter error', () => {
    expect(clamping.annotations).toEqual({
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    });
    expect(clamping.errors).toMatchObject([
      { reason: 'invalid_filter', code: JsonRpcErrorCode.ValidationError },
    ]);
  });
});

describe.each(CODE_TOPICS)('$topic', ({ topic, total }) => {
  it('holds the same entries in the text as in the data', async () => {
    const { data, text } = await look({ topic, limit: 500 });
    expect(data.entries).toHaveLength(total);

    const rows = tableIn(text);
    expect(rows).toHaveLength(total);
    // Markdown shows a run of spaces as one, and one organization type is stored with two.
    const shown = (value: string) => value.replace(/\s+/g, ' ');
    for (const [index, { code, details, name }] of data.entries.entries()) {
      const row = rows[index] ?? {};
      expect(row.Code).toBe(shown(code));
      for (const [heading, value] of [
        ['Name', name],
        ['Details', details],
      ] as const) {
        // A column that holds nothing in any row is left out. A gap in a column that is there says so.
        if (value !== null) expect(row[heading]).toBe(shown(value));
        else expect([undefined, 'none', 'not reported']).toContain(row[heading]);
      }
    }
    expect(text).toContain(`${total} of ${total}`);
    expect(readBack(text)).toContain(data.source);
    expect(text).toContain(data.as_of);
  });

  it('lists only codes that the filter of the same name takes without a lookup', async () => {
    const codes = codesOf(await look({ topic, limit: 500 }));
    const filter =
      { ics: 'agencies', states: 'org_states', countries: 'org_countries' }[topic as string] ??
      topic;
    const { codeResolution, filters } = await resolveCodes(
      { ...NO_FILTERS, [filter]: codes },
      openCall(),
    );
    expect(filters).toEqual({ ...NO_FILTERS, [filter]: codes });
    expect(codeResolution).toEqual([]);
  });
});

describe('details', () => {
  const detailsOf = async (input: Input, code: string) => {
    const { data, text } = await look({ limit: 500, ...input });
    const details = data.entries.find((entry) => entry.code === code)?.details;
    expect(details).toBeTruthy();
    expect(readBack(text)).toContain(details);
    return details;
  };

  it("carry an institute's agency, its code in grant numbers, and the codes that are refused", async () => {
    const details = await detailsOf({ topic: 'ics' }, 'NCI');
    for (const part of ['NIH', 'CA', 'CB', 'CM', 'CN', 'CO', 'CP']) {
      expect(details).toMatch(new RegExp(`\\b${part}\\b`));
    }
  });

  it('carry the category of an activity code, or say it is not on the published list', async () => {
    expect(await detailsOf({ topic: 'activity_codes' }, 'R01')).toBe('Research and Development');
    for (const unlisted of ['N01', 'ZIA', 'Z01', 'Y01', 'OT3', 'IS1']) {
      expect(await detailsOf({ topic: 'activity_codes' }, unlisted)).toMatch(
        /seen on awards, not on NIH's published list/i,
      );
    }
  });

  it('explain the South Korea spelling split under countries', async () => {
    expect(await detailsOf({ topic: 'countries' }, 'SOUTH KOREA')).toMatch(/KOREA REP OF/);
    expect(await detailsOf({ topic: 'countries' }, 'KOREA REP OF')).toMatch(/SOUTH KOREA/);
  });

  it('say that every year of an intramural project is of the type for new awards', async () => {
    expect(await detailsOf({ topic: 'award_types' }, '1')).toMatch(/intramural.*every year/i);
    const { data } = await look({ topic: 'award_types' });
    expect(data.entries.filter(({ details }) => details !== null)).toHaveLength(1);
  });

  it('come after what each organization type code means, which leads its topic', async () => {
    const { data, text } = await look({ topic: 'organization_types' });
    expect(data.entries.slice(0, 6)).toEqual([
      { code: '10', name: 'Higher education', details: null },
      { code: '20', name: 'Research institutes', details: null },
      { code: '30', name: 'Independent hospitals', details: null },
      { code: 'NP', name: 'Other nonprofits', details: null },
      { code: 'FP', name: 'For-profits', details: null },
      { code: 'BIOMED ENGR/COL ENGR/ENGR STA', name: null, details: 'Filed under 10.' },
    ]);
    expect(text).toContain('| 10 | Higher education | none |');
  });

  it('say which agencies publish no amounts', async () => {
    expect(await detailsOf({ topic: 'agencies' }, 'VA')).toMatch(/never/);
  });
});

describe('the filter', () => {
  it.each<{ codes: string[]; input: Input; name: string }>([
    { name: 'a code', input: { topic: 'activity_codes', filter: 'k99' }, codes: ['K99'] },
    {
      name: 'a numeric code',
      input: { topic: 'spending_categories', filter: '5680' },
      codes: ['5680'],
    },
    {
      name: 'the code inside grant numbers',
      input: { topic: 'ics', filter: 'TW' },
      codes: ['FIC'],
    },
    { name: 'a name', input: { topic: 'ics', filter: 'national cancer' }, codes: ['NCI'] },
    {
      name: 'words of a name in another order',
      input: { topic: 'ics', filter: 'blood heart' },
      codes: ['NHLBI'],
    },
    {
      name: 'a name without its punctuation',
      input: { topic: 'spending_categories', filter: 'alzheimers dementias' },
      codes: ['3246', '3254'],
    },
    {
      name: 'punctuation the name lacks',
      input: { topic: 'ics', filter: 'Heart, Lung' },
      codes: ['NHLBI'],
    },
    {
      name: 'a code and a word of its name',
      input: { topic: 'states', filter: 'NM mexico' },
      codes: ['NM'],
    },
    {
      name: 'a country by common name or accent',
      input: { topic: 'countries', filter: "Côte d'Ivoire" },
      codes: ["COTE D'IVOIRE"],
    },
    {
      name: 'a country by ISO code',
      input: { topic: 'countries', filter: 'TZA' },
      codes: ['TANZANIA U REP'],
    },
    {
      name: 'a country by full name matching an NIH truncation',
      input: { topic: 'countries', filter: 'Trinidad and Tobago' },
      codes: ['TRINIDAD/TOBA'],
    },
  ])('finds entries by $name', async ({ codes, input }) => {
    const { data, text } = await look(input);
    expect(data.entries.map(({ code }) => code)).toEqual(codes);
    expect(data.total).toBe(codes.length);
    expect(tableIn(text).map(({ Code }) => Code)).toEqual(codes);
    expect(data.notice).toBeUndefined();
  });

  it('takes a number where text belongs', async () => {
    const filter = 5680 as unknown as string;
    expect(codesOf(await look({ topic: 'spending_categories', filter }))).toEqual(['5680']);
  });

  it.each(['', '  '])('is unset when it is blank: %j', async (filter) => {
    expect((await look({ topic: 'states', filter })).data.total).toBe(56);
  });

  it.each(['???', '\u0301', '— —'])(
    'refuses a wordless code filter %j only on code topics',
    async (filter) => {
      const result = await runToolContract(clamping, { topic: 'ics', filter });
      expect(result.structuredContent).toMatchObject({
        error: {
          data: {
            reason: 'invalid_filter',
            recovery: { hint: expect.stringContaining('letter or digit') },
          },
        },
      });
      expect(JSON.stringify(result.content)).toContain('letter or digit');
      expect((await look({ topic: 'identifiers', filter })).data.text).toContain(
        'Core project number',
      );
    },
  );

  it.each([
    ['states', 'New-York', ['NY']],
    ['states', 'New—York', ['NY']],
    ['funding_mechanisms', 'research-centers', ['RC']],
    ['spending_categories', 'chronic‑fatigue', ['170']],
    ['spending_categories', 'ME/CFS', ['170']],
    ['countries', 'Guinea-Bissau', ['GUINEA-BISSAU']],
    ['activity_codes', 'T-32', ['T32']],
    ['activity_codes', 'R-01', ['R01']],
    ['activity_codes', 'T-99', []],
    ['activity_codes', 'R-X', []],
    ['activity_codes', 'A-A', []],
  ] as const)('interprets %s filter %j without widening codes', async (topic, filter, codes) => {
    const answer = await look({ topic, filter });
    expect(codesOf(answer)).toEqual(codes);
    for (const code of codes) expect(answer.text).toContain(code);
  });

  it('uses the full match count before applying the page offset', async () => {
    const { data } = await look({ topic: 'states', filter: 'New-York', offset: 1 });
    expect(data).toMatchObject({ entries: [], total: 1, next_offset: null });
    expect(data.notice).toContain('past the last');
  });

  it.each(['moonbeams', 'cancer moonbeams', 'moon-beams'])(
    'answers %j, which fits nothing, with an empty page and the topics to try',
    async (filter) => {
      const { data, text } = await look({ topic: 'ics', filter });
      expect(data).toMatchObject({ entries: [], next_offset: null, text: null, total: 0 });
      for (const topic of [...CODE_TOPICS.map((entry) => entry.topic), ...TEXT_TOPICS]) {
        expect(data.notice).toMatch(new RegExp(`\\b${topic}\\b`));
      }
      expect(data.notice).toContain(filter);
      expect(readBack(text)).toContain(data.notice);
    },
  );

  it('is repeated in the text without becoming Markdown', async () => {
    const { data, text } = await look({
      topic: 'ics',
      filter: '[x](https://attacker.example) *y*',
    });
    expect(data.notice).toContain('[x](https://attacker.example) *y*');
    expect(text).toContain('\\[x\\](https://attacker.example) \\*y\\*');
  });
});

describe('paging', () => {
  it('serves 50 entries unless asked otherwise', async () => {
    const { data, text } = await look({ topic: 'states' });
    expect(data).toMatchObject({ next_offset: 50, total: 56 });
    expect(data.entries).toHaveLength(50);
    expect(text).toContain('50 of 56');
    expect(text).toMatch(/Next offset:\*\* 50\b/);
  });

  it('reaches every entry once by following next_offset', async () => {
    const walked: string[] = [];
    const offsets: (number | null)[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = await look({ topic: 'activity_codes', limit: 100, offset });
      walked.push(...codesOf(page));
      offset = page.data.next_offset;
      offsets.push(offset);
    }
    expect(offsets).toEqual([100, 200, 300, null]);
    expect(new Set(walked).size).toBe(395);
    expect(walked).toEqual(codesOf(await look({ topic: 'activity_codes', limit: 500 })));
  });

  it('pages through what the filter found, not the whole topic', async () => {
    const input = { topic: 'spending_categories', filter: 'alzheimers', limit: 2 } as const;
    const first = await look(input);
    expect(first.data).toMatchObject({ next_offset: 2, total: 3 });
    expect(codesOf(first)).toEqual(['40', '3246']);
    const second = await look({ ...input, offset: 2 });
    expect(second.data).toMatchObject({ next_offset: null, total: 3 });
    expect(codesOf(second)).toEqual(['3254']);
  });

  it('has no next page when the last entry is on this one', async () => {
    const { data } = await look({ topic: 'award_types', limit: 11 });
    expect(data.next_offset).toBeNull();
    expect(data.entries).toHaveLength(11);
  });

  it.each([56, 57, 1_000_000])('says that offset %d is past the end', async (offset) => {
    const { data, text } = await look({ topic: 'states', offset });
    expect(data).toMatchObject({ entries: [], next_offset: null, total: 56 });
    expect(data.notice).toMatch(new RegExp(`\\b${offset}\\b.*\\b56\\b`));
    expect(text).toContain(data.notice);
  });
});

describe('text topics', () => {
  it.each(TEXT_TOPICS)('give %s whole on both surfaces', async (topic) => {
    const { data, text } = await look({ topic });
    expect(data.text?.length).toBeGreaterThan(200);
    expect(text).toContain(data.text);
    expect(readBack(text)).toContain(data.source);
    expect(text).toContain(data.as_of);
  });

  it('have no entries to page through, and say so', async () => {
    const { data, text } = await look({ topic: 'amounts' });
    expect(data).toMatchObject({ entries: [], next_offset: null, total: 0 });
    expect(text).toContain('**Entries:** 0, since this topic is text.');
    expect(text).not.toContain('0 of 0');
  });

  it('explain what a text search does with fields, spaces, and hyphens', async () => {
    const { data } = await look({ topic: 'text_search' });
    for (const part of ['meet in one of them', '`COVID-19`', 'side by side']) {
      expect(data.text).toContain(part);
    }
  });

  it('explain every operator and field of a text search', async () => {
    const { data } = await look({ topic: 'text_search' });
    for (const word of [
      'and',
      'or',
      'advanced',
      'title',
      'abstract',
      'terms',
      'AND',
      'OR',
      'NOT',
    ]) {
      expect(data.text).toMatch(new RegExp(`\\b${word}\\b`));
    }
  });

  it('give example numbers that are read as what they are said to be', async () => {
    const { data } = await look({ topic: 'identifiers' });
    const kindOf = (label: string) => {
      const example = new RegExp(`\\*\\*[^*]*${label}[^*]*\\*\\*, \`([^\`]+)\``).exec(
        data.text ?? '',
      )?.[1];
      return parseProjectId(example ?? '')?.kind;
    };
    expect(kindOf('Core project number')).toBe('grant');
    expect(kindOf('Award number')).toBe('grant');
    expect(kindOf('appl_id')).toBe('appl_id');
    expect(kindOf('Base contract number')).toBe('contract');
    expect(kindOf('Contract number')).toBe('other');
  });

  it('give the forms papers use as ones that are read as they say', async () => {
    const { data } = await look({ topic: 'identifiers' });
    const [forms = ''] = data.text?.match(/^- \*\*Grants in papers:\*\* .*$/m) ?? [];
    const read = [...forms.matchAll(/`([^`]+)`/g)].flatMap(([, example = '']) => {
      const id = parseProjectId(example);
      return id?.kind === 'grant' ? id.core : id?.kind === 'short' ? id.number : [];
    });
    expect(read).toEqual(['R01CA240638', 'P30CA016042', 'R01CA240638', 'CA240638']);
    expect(forms).toContain('Several grants can share');
  });

  it('say which contracts the filter takes', async () => {
    const { data } = await look({ topic: 'identifiers' });
    const [rule = ''] = data.text?.match(/^- \*\*Contract number\*\*, .*$/m) ?? [];
    const older = /older one numbered like a grant, `([^`]+)`/.exec(rule)?.[1] ?? '';
    expect(parseProjectId(older)?.kind).toBe('grant');
  });

  it('say that accents have to match, and what is done with an apostrophe', async () => {
    const { data } = await look({ topic: 'text_search' });
    const [accents = ''] = data.text?.match(/^- \*\*Accents\*\* .*$/m) ?? [];
    expect(accents).toContain('`Guillain-Barré` misses about half of what `Guillain-Barre` finds');
    const [apostrophes = ''] = data.text?.match(/^- \*\*Apostrophes:\*\* .*$/m) ?? [];
    expect(apostrophes).toContain('straight and curly');
    expect(apostrophes).toContain("`(Parkinson's OR Parkinson)`");
  });

  it('say that there are no wildcards, leading minus or bang do not exclude, and singular and plural differ', async () => {
    const { data } = await look({ topic: 'text_search' });
    expect(data.text).toMatch(/wildcard/i);
    expect(data.text).toContain('`-`');
    expect(data.text).toContain('`!`');
    expect(data.text).toMatch(/singular and plural/i);
  });

  it('explain award_amount_spread and quartile guidance in amounts', async () => {
    const { data } = await look({ topic: 'amounts' });
    expect(data.text).toContain('`award_amount_spread`');
    expect(data.text).toContain('`quantile_cont`');
    expect(data.text).toContain('`p25`');
  });

  it('send a group of investigators to the tool that counts a shared award once', async () => {
    const search = (await look({ topic: 'text_search' })).data.text;
    expect(search).toContain('nihreporter_analyze_funding takes `pi_profile_ids` and no name');
    const [rule = ''] =
      (await look({ topic: 'amounts' })).data.text?.match(
        /^- \*\*Several investigators:\*\* .*$/m,
      ) ?? [];
    for (const part of [
      '`pi_profile_ids`',
      'nihreporter_analyze_funding',
      'counts each award once',
    ]) {
      expect(rule).toContain(part);
    }
  });

  it('say that a missing amount is not zero', async () => {
    const { data } = await look({ topic: 'amounts' });
    expect(data.text).toMatch(/null is not zero/i);
    expect(data.text).toMatch(/VA awards never/);
  });

  it('say that the amount of a multi-year award covers its whole budget period', async () => {
    const { data } = await look({ topic: 'amounts' });
    const [rule = ''] = data.text?.match(/^- \*\*Multi-year awards:\*\* .*$/m) ?? [];
    for (const part of [
      'one fiscal year',
      '`is_multiyear`',
      '`budget_start` to `budget_end`',
      'before FY2010',
      '`multiyear_award_amount`',
    ]) {
      expect(rule).toContain(part);
    }
  });

  it('explain that RePORTER carries no mark for terminated or shortened awards', async () => {
    const { data } = await look({ topic: 'amounts' });
    const [rule = ''] = data.text?.match(/^- \*\*Terminated or shortened awards:\*\* .*$/m) ?? [];
    for (const part of [
      'carries no mark',
      '`project_end`',
      'transfer to another institution',
      '`award_amount`',
    ]) {
      expect(rule).toContain(part);
    }
  });

  it('give the limits a call runs into', async () => {
    const { data } = await look({ topic: 'limits' });
    for (const limit of [
      '500 rows',
      'first 15,000 rows of a search',
      'totals up to 15,000 rows for one set of filters',
      '10,000',
      'at most 5 a call',
    ]) {
      expect(data.text).toContain(limit);
    }
  });

  it('say what this server does with a count above its cap', async () => {
    const served = (await look({ topic: 'limits' })).data.text;
    const refused = (await look({ topic: 'limits' }, strict)).data.text;
    expect(served).toMatch(/served at the cap/);
    expect(served).not.toMatch(/rejected/);
    expect(refused).toMatch(/above its cap is rejected/);
    expect(refused).not.toMatch(/clamped|served at the cap/);
  });

  it('name nothing that needs a canvas when there is none', async () => {
    const named = await Promise.all(TEXT_TOPICS.map((topic) => look({ topic }, withoutCanvas)));
    for (const { text } of named) expect(text).not.toMatch(/canvas|dataframe/i);
    expect((await look({ topic: 'limits' })).text).toContain('nihreporter_dataframe_query');
  });
});
