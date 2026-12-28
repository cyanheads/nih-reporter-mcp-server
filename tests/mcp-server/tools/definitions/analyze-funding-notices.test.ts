/**
 * @fileoverview What an analysis says about its own figures: each notice by itself, in the singular and the
 * plural, and several joined into one.
 * @module tests/mcp-server/tools/definitions/analyze-funding-notices.test
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fundedRow, fundedRows, subprojectRow } from '../../../fixtures/funded-rows.js';
import { contractYear, organization } from '../../../fixtures/lookup-rows.js';
import type { SourceProject } from '../../../fixtures/source-rows.js';
import { spendCall, stopClock, useCanvas } from '../../../helpers/canvas.js';
import { pageOf, useFakeNih } from '../../../helpers/fake-nih.js';
import {
  type Analysis,
  analyze,
  buildFundingTools,
  failureOf,
} from '../../../helpers/funding-tools.js';
import { serve } from '../../../helpers/nih-source.js';

useCanvas();
const nih = useFakeNih({ requestIntervalMs: 0 });

const FY2024 = { fiscal_years: [2024] };

afterEach(() => {
  vi.useRealTimers();
});

/** Asserts that the notice is these sentences and nothing else, in the structure and in the text. */
function expectNotice({ notice, text }: Analysis, ...sentences: string[]): void {
  for (const sentence of sentences) expect(notice).toContain(sentence);
  expect(notice).toHaveLength(sentences.join(' ').length);
  expect(text).toContain(`> ${notice}`);
}

describe('no notice', () => {
  it('comes with figures that need none', async () => {
    nih.projects([fundedRow(1001, 10), fundedRow(1002, 20)]);
    const answer = await analyze({ ...FY2024, org_names: ['LAKEHOLLOW'] });
    expect(answer.notice).toBeUndefined();
    expect(answer).toMatchObject({ clamped: [], code_resolution: [], unmatched_values: [] });
  });
});

describe('a cohort without a match', () => {
  it('says what to do next', async () => {
    nih.projects([]);
    expectNotice(
      await analyze(FY2024),
      'No award-years matched. Drop the narrowest filter and call nihreporter_analyze_funding again.',
    );
  });
});

describe('a fiscal year that is still open', () => {
  const OPEN = (year: number) =>
    `FY${year} is still being awarded, so it isn't comparable with earlier years.`;
  const rows = [2025, 2026, 2027].map((fiscal_year, index) =>
    fundedRow(1001 + index, 10, { fiscal_year }),
  );

  it.each([
    {
      name: 'on the last day of FY2026',
      at: Date.UTC(2026, 8, 30, 23, 59, 59),
      open: [2026, 2027],
    },
    { name: 'on October 1, when FY2027 starts', at: Date.UTC(2026, 9, 1), open: [2027] },
    { name: 'in January, in the middle of FY2027', at: Date.UTC(2027, 0, 1), open: [2027] },
  ])('is named $name', async ({ at, open }) => {
    stopClock(at);
    nih.projects(rows);
    expectNotice(await analyze({ agencies: ['NCI'] }), ...open.map(OPEN));
  });

  it('is not named once it is over', async () => {
    stopClock(Date.UTC(2027, 9, 1));
    nih.projects(rows);
    expect((await analyze({ agencies: ['NCI'] })).notice).toBeUndefined();
  });
});

describe('award-years without an amount', () => {
  it.each([
    {
      count: 1,
      says: '1 award-year carries no published amount and is not in the total.',
    },
    {
      count: 2,
      says: '2 award-years carry no published amount and are not in the total.',
    },
  ])('are counted out: $count', async ({ count, says }) => {
    nih.projects([
      fundedRow(1001, 10),
      ...Array.from({ length: count }, (_, index) => fundedRow(1002 + index, null)),
    ]);
    expectNotice(await analyze(FY2024), says);
  });
});

describe('multi-year awards', () => {
  const Y = { multiyear_award_flag: 'Y' };

  it.each([
    {
      name: 'one',
      rows: [fundedRow(1001, 2_559_918, Y), fundedRow(1002, 657_946)],
      says: "1 award-year, with $2,559,918 of the total, is a multi-year award: one amount pays for the whole budget period and is booked in one fiscal year. Each group's part is in multiyear_award_amount. Set it apart before comparing years.",
    },
    {
      name: 'several',
      rows: [
        fundedRow(1001, 1_000_000, Y),
        fundedRow(1002, 898_334.5, { ...Y, fiscal_year: 2025 }),
        fundedRow(1003, 5),
      ],
      says: "2 award-years, with $1,898,334.50 of the total, are multi-year awards: one amount pays for the whole budget period and is booked in one fiscal year. Each group's part is in multiyear_award_amount. Set it apart before comparing years.",
    },
    {
      name: 'more than a thousand',
      rows: Array.from({ length: 1200 }, (_, index) => fundedRow(1001 + index, 10, Y)),
      says: "1,200 award-years, with $12,000 of the total, are multi-year awards: one amount pays for the whole budget period and is booked in one fiscal year. Each group's part is in multiyear_award_amount. Set it apart before comparing years.",
    },
    {
      name: 'one of $0',
      rows: [fundedRow(1001, 0, Y), fundedRow(1002, 10)],
      says: "1 award-year, with $0 of the total, is a multi-year award: one amount pays for the whole budget period and is booked in one fiscal year. Each group's part is in multiyear_award_amount. Set it apart before comparing years.",
    },
  ])('are set apart from the rest of the total: $name', async ({ rows, says }) => {
    nih.projects(rows);
    expectNotice(await analyze({ agencies: ['NCI'] }), says);
  });

  it.each([
    {
      count: 1,
      missing: '1 award-year carries no published amount and is not in the total.',
      says: '1 award-year is a multi-year award: one amount pays for the whole budget period and is booked in one fiscal year.',
    },
    {
      count: 2,
      missing: '2 award-years carry no published amount and are not in the total.',
      says: '2 award-years are multi-year awards: one amount pays for the whole budget period and is booked in one fiscal year.',
    },
  ])(
    'are counted and nothing more when none has an amount: $count',
    async ({ count, missing, says }) => {
      nih.projects([
        fundedRow(1001, 10),
        ...Array.from({ length: count }, (_, index) => fundedRow(1002 + index, null, Y)),
      ]);
      const answer = await analyze(FY2024);
      expectNotice(answer, missing, says);
      expect(answer.totals).toMatchObject({
        multiyear_award_amount: null,
        multiyear_award_years: count,
      });
    },
  );

  it.each([
    { name: 'are all marked as not one', flags: ['N', 'N'], count: 0, unknown: 0 },
    { name: 'are not marked at all', flags: [null, null], count: null, unknown: 2 },
    { name: 'are marked as not one or not at all', flags: ['N', null], count: 0, unknown: 1 },
  ])('are not remarked on when the awards $name', async ({ count, flags, unknown }) => {
    nih.projects(
      flags.map((multiyear_award_flag, index) =>
        fundedRow(1001 + index, 10, { multiyear_award_flag }),
      ),
    );
    const { notice, totals } = await analyze(FY2024);
    expect(notice).toBeUndefined();
    expect(totals).toMatchObject({
      multiyear_award_amount: null,
      multiyear_award_years: count,
      multiyear_unknown_award_years: unknown,
    });
  });

  it('are not remarked on when only a subproject that does not count is one', async () => {
    nih.projects([
      fundedRow(1001, 10, { project_num: '5P30CA900500-12' }),
      subprojectRow(1002, 5, Y),
    ]);
    const { notice, totals } = await analyze({ text: 'tides' });
    expect(notice).toBeUndefined();
    expect(totals?.multiyear_award_years).toBe(0);
  });
});

describe('subprojects that stand in for a parent award', () => {
  it.each([
    {
      count: 1,
      says: /^1 subproject matched where its parent award didn't, and is counted in its place\. NIH's amounts for a center's subprojects can add up to more than the center's own award\.$/,
    },
    {
      count: 2,
      says: /^2 subprojects matched where their parent award didn't, and are counted in place of their parents\. NIH's amounts for a center's subprojects can add up to more than the center's own award\.$/,
    },
  ])('are said to: $count', async ({ count, says }) => {
    nih.projects(Array.from({ length: count }, (_, index) => subprojectRow(2001 + index, 10)));
    const answer = await analyze({ text: 'tides' });
    expect(answer.notice).toMatch(says);
    expect(answer.text).toContain(`> ${answer.notice}`);
  });
});

describe('values that nothing in the cohort carries', () => {
  it.each([
    {
      name: 'one',
      org_names: ['LAKEHOLLOW', 'OREGON HEALTH AND SCIENCE UNIVERSITY'],
      unmatched: ['OREGON HEALTH AND SCIENCE UNIVERSITY'],
      says: 'Nothing in this set matches "OREGON HEALTH AND SCIENCE UNIVERSITY". Any other filter may have left its awards out. Otherwise check the spelling, and for an organization search one distinctive word of its name alone.',
    },
    {
      name: 'two',
      org_names: ['GULLHAVEN', 'LAKEHOLLOW', 'WESTERMOOR'],
      unmatched: ['GULLHAVEN', 'WESTERMOOR'],
      says: 'Nothing in this set matches "GULLHAVEN", "WESTERMOOR". Any other filter may have left its awards out. Otherwise check the spelling, and for an organization search one distinctive word of its name alone.',
    },
  ])('are named: $name', async ({ org_names, says, unmatched }) => {
    nih.projects(fundedRows(1001, 2, 10));
    const answer = await analyze({ org_names });
    expect(answer.unmatched_values).toEqual(
      unmatched.map((value) => ({ filter: 'org_names', value })),
    );
    expectNotice(answer, says);
    for (const value of unmatched) expect(answer.text).toContain(`org_names: "${value}"`);
  });

  it('are found among subprojects that do not count', async () => {
    // The subproject alone is at the organization asked for, so the value did match something.
    nih.projects([
      fundedRow(1001, 10, { project_num: '5P30CA900500-12' }),
      subprojectRow(1002, 5, { opportunity_number: 'RFA-CA-00-002' }),
    ]);
    const answer = await analyze({
      opportunity_numbers: ['PAR-00-001', 'RFA-CA-00-002'],
      text: 'tides',
    });
    expect(answer.totals?.award_years).toBe(1);
    expect(answer.unmatched_values).toEqual([]);
  });

  it('are not looked for before the cohort is complete', async () => {
    stopClock();
    nih.projects((request) => {
      spendCall();
      return pageOf(fundedRows(1001, 600, 10), request);
    });
    const answer = await analyze({ org_names: ['GULLHAVEN'] });
    expect(answer.cohort.complete).toBe(false);
    expect(answer.unmatched_values).toBeNull();
    expect(answer.text).toContain('**Values found on no award in the set:** not checked');
    expect(answer.notice).not.toContain('GULLHAVEN');
  });
});

describe('a name given only in the possessive', () => {
  const says =
    'RePORTER takes a word with \'s and the same word without it for two different ones, and text has only the first. To cover both forms, write (Parkinson\'s OR Parkinson) in text, with text_operator "advanced".';

  it('is given in both forms with finished totals', async () => {
    nih.projects([fundedRow(1001, 10)]);
    expectNotice(await analyze({ text: "Parkinson's disease" }), says);
    expect(nih.requests[0]?.body.criteria.advanced_text_search).toMatchObject({
      operator: 'and',
      search_text: '("Parkinson\'s" OR "Parkinson’s") AND disease',
    });
  });

  it('is given in both forms before the cohort is complete', async () => {
    stopClock();
    nih.projects((request) => {
      spendCall();
      return pageOf(fundedRows(1001, 600, 10), request);
    });
    const answer = await analyze({ text: "Parkinson's disease" });
    expect(answer.cohort.complete).toBe(false);
    expect(answer.notice?.endsWith(says)).toBe(true);
    expect(answer.text).toContain(`> ${answer.notice}`);
  });

  it('is not remarked on once both forms are in text', async () => {
    nih.projects([fundedRow(1001, 10)]);
    const answer = await analyze({
      text: "(Parkinson's OR Parkinson) AND disease",
      text_operator: 'advanced',
    });
    expect(answer.notice).toBeUndefined();
  });
});

describe('text with exclusion signs or wildcards', () => {
  it.each([true, false])('warns when lowercase not was ignored (complete %s)', async (complete) => {
    if (complete) nih.projects([fundedRow(1001, 10)]);
    else {
      stopClock();
      nih.projects((request) => {
        spendCall();
        return pageOf(fundedRows(1001, 600, 10), request);
      });
    }
    const answer = await analyze({ text: 'cancer not breast*', text_operator: 'or' });
    expect(answer.cohort.complete).toBe(complete);
    expect(answer.notice).toContain('NOT with text_operator "advanced"');
    expect(answer.notice).toContain('wildcards');
    expect(answer.text).toContain(`> ${answer.notice}`);
  });

  it('emits exclusion and wildcard notices on complete cohorts without refusing', async () => {
    nih.projects([fundedRow(1001, 10)]);
    const excl = await analyze({ text: 'cancer -breast' });
    expect(excl.notice).toContain('NOT');
    expect(excl.notice).toContain('text_operator "advanced"');
    expect(excl.text).toContain('text_operator "advanced"');

    const wild = await analyze({ text: 'immunotherap*' });
    expect(wild.notice).toMatch(/wildcard/i);
    expect(wild.notice).toContain('OR');

    const both = await analyze({ text: 'immunotherap* -breast' });
    expect(both.notice).toContain('NOT');
    expect(both.notice).toMatch(/wildcard/i);
  });

  it('emits exclusion and wildcard notices before the cohort is complete', async () => {
    stopClock();
    nih.projects((request) => {
      spendCall();
      return pageOf(fundedRows(1001, 600, 10), request);
    });
    const answer = await analyze({ text: "Parkinson's immunotherap* -breast" });
    expect(answer.cohort.complete).toBe(false);
    expect(answer.notice).toContain("Parkinson's");
    expect(answer.notice).toContain('NOT');
    expect(answer.notice).toMatch(/wildcard/i);
  });

  it.each(['What drives metastasis?', 'HLA-A*02:01', '(-)-epigallocatechin', 'COVID-19'])(
    'is silent for %j',
    async (text) => {
      nih.projects([fundedRow(1001, 10)]);
      expect((await analyze({ text })).notice).toBeUndefined();
    },
  );
});

describe('an opportunity number that matches several or only as a partial/wildcard', () => {
  it('retains a trailing hyphen in the criteria and unmatched values', async () => {
    nih.projects([]);
    const answer = await analyze({ opportunity_numbers: ['PA 20 185 -'] });
    expect(nih.requests[0]?.body.criteria.opportunity_numbers).toEqual(['PA-20-185-']);
    expect(answer.unmatched_values).toContainEqual({
      filter: 'opportunity_numbers',
      value: 'PA-20-185-',
    });
    expect(answer.text).toContain('PA-20-185-');
  });

  it('sends a pasted grant, name and annotated opportunity without broadening the cohort', async () => {
    nih.projects([]);
    const answer = await analyze({
      project_nums: ['1R01CA900001—01'],
      org_names: ['Carolina—Chapel'],
      opportunity_numbers: ['PAR—21—035 (R01)'],
    });
    expect(nih.requests[0]?.body.criteria).toMatchObject({
      project_nums: ['R01CA900001'],
      org_names: ['Carolina-Chapel'],
      opportunity_numbers: ['PAR-21-035'],
    });
    expect(answer.code_resolution).toContainEqual(
      expect.objectContaining({ sent_as: 'PAR-21-035', note: expect.stringContaining('R01') }),
    );
    expect(answer.text).toContain('PAR-21-035');
    expect(answer.unmatched_values).toContainEqual({
      filter: 'opportunity_numbers',
      value: 'PAR-21-035',
    });
  });

  it.each([
    [{ org_countries: ['USA', '\u0308'] }, 'unknown_code'],
    [{ opportunity_numbers: ['PA-20-185', '(R01)'] }, 'invalid_filter'],
    [{ opportunity_numbers: ['PA-20-185 (CA98)'] }, 'invalid_filter'],
  ] as const)('refuses %j before any request', async (input, reason) => {
    nih.projects([]);
    const error = await failureOf(buildFundingTools().analyze, input);
    expect(error.data.reason).toBe(reason);
    expect(error.text).toContain(reason);
    expect(nih.requests).toHaveLength(0);
  });
  it('names matched opportunity numbers with counts and caps at 10 with group_by pointer', async () => {
    const numbers = Array.from({ length: 12 }, (_, i) => `PA-20-18${i}`);
    nih.projects(
      numbers.map((opportunity_number, i) => fundedRow(1001 + i, 10, { opportunity_number })),
    );
    const answer = await analyze({ opportunity_numbers: ['PA-20-18'] });
    expect(answer.unmatched_values).toEqual([]);
    expect(answer.notice).toContain('"PA-20-18" matches 12 opportunity numbers:');
    expect(answer.notice).toContain('and 2 more.');
    expect(answer.notice).toContain('group_by "opportunity_number" lists them all.');
  });

  it('emits a notice when a substring matches a single opportunity number and none for exact match', async () => {
    nih.projects([fundedRow(1001, 10, { opportunity_number: 'PAR-21-035' })]);
    const partial = await analyze({ opportunity_numbers: ['AR-21-035'] });
    expect(partial.unmatched_values).toEqual([]);
    expect(partial.notice).toContain('"AR-21-035" matches PAR-21-035 (1 award-year).');

    const exact = await analyze({ opportunity_numbers: ['par-21-035'] });
    expect(exact.unmatched_values).toEqual([]);
    expect(exact.notice).toBeUndefined();
  });
});

describe('an organization name that finds several organizations', () => {
  /** `counts` award-years of $10 for each name, each organization with an id of its own. */
  const filedUnder = (counts: Record<string, number>): SourceProject[] =>
    Object.entries(counts).flatMap(([name, count], index) =>
      fundedRows(1001 + index * 100, count, 10, {
        organization: organization(name, String(index + 1)),
      }),
    );
  const HOW_TO_CHOOSE =
    'To keep only some of them, send their full names in org_names with org_match "exact".';

  const WESTERMOOR = {
    'UNIVERSITY OF WESTERMOOR': 4,
    'EASTERN WESTERMOOR UNIVERSITY': 1,
    'WESTERMOOR UNIVERSITY': 7,
    'WESTERMOOR STATE UNIVERSITY': 1,
  };

  it('is said to, with the award-years of each', async () => {
    serve(nih, { projects: filedUnder(WESTERMOOR) });
    const answer = await analyze({ ...FY2024, org_names: ['Westermoor University'] });
    expectNotice(
      answer,
      '"Westermoor University" matches 4 organizations: WESTERMOOR UNIVERSITY (7 award-years), UNIVERSITY OF WESTERMOOR (4), EASTERN WESTERMOOR UNIVERSITY (1), and WESTERMOOR STATE UNIVERSITY (1).',
      'One of them has exactly that name.',
      HOW_TO_CHOOSE,
    );
    expect(answer.unmatched_values).toEqual([]);
    expect(answer.totals).toMatchObject({ award_years: 13, total_award_amount: 130 });
    expect(nih.requests).toHaveLength(1);
  });

  it('gives back the same total when its advice is taken for every name', async () => {
    serve(nih, { projects: filedUnder(WESTERMOOR) });
    const org_names = Object.keys(WESTERMOOR);
    const answer = await analyze({ ...FY2024, org_match: 'exact', org_names });
    expect(answer.notice).toBeUndefined();
    expect(answer.unmatched_values).toEqual([]);
    expect(answer.totals).toMatchObject({ award_years: 13, total_award_amount: 130 });
  });

  it('has the first ten named and the rest counted', async () => {
    const names = Array.from({ length: 38 }, (_, index) => `GULLHAVEN CENTER ${index + 10}`);
    serve(nih, { projects: filedUnder(Object.fromEntries(names.map((name) => [name, 1]))) });
    expectNotice(
      await analyze({ ...FY2024, org_names: ['GULLHAVEN CENTER'] }),
      '"GULLHAVEN CENTER" matches 38 organizations: GULLHAVEN CENTER 10 (1 award-year), GULLHAVEN CENTER 11 (1), GULLHAVEN CENTER 12 (1), GULLHAVEN CENTER 13 (1), GULLHAVEN CENTER 14 (1), GULLHAVEN CENTER 15 (1), GULLHAVEN CENTER 16 (1), GULLHAVEN CENTER 17 (1), GULLHAVEN CENTER 18 (1), GULLHAVEN CENTER 19 (1), and 28 more.',
      'group_by "organization" lists them all. Follow next_offset with group_offset to see the rest.',
      HOW_TO_CHOOSE,
    );
  });

  it('is judged by the award-years that count', async () => {
    // The subproject is at another campus, and its money is inside the parent's.
    nih.projects([
      fundedRow(1001, 10, {
        organization: organization('WESTERMOOR UNIVERSITY', '1'),
        project_num: '5P30CA900500-12',
      }),
      subprojectRow(1002, 5, { organization: organization('WESTERMOOR STATE UNIVERSITY', '2') }),
    ]);
    const answer = await analyze({ org_names: ['WESTERMOOR UNIVERSITY'], text: 'tides' });
    expect(answer.totals?.award_years).toBe(1);
    expect(answer.notice).toBeUndefined();
  });

  it.each<{ input: { org_match?: 'exact'; org_names: string[] }; name: string }>([
    { name: 'finds one name under two ids', input: { org_names: ['GULLHAVEN'] } },
    {
      name: 'is matched whole, beside another that is',
      input: { org_match: 'exact', org_names: ['Gullhaven College', 'LAKEHOLLOW COLLEGE'] },
    },
    {
      name: 'finds one name, and another value finds the other',
      input: { org_names: ['GULLHAVEN', 'LAKEHOLLOW'] },
    },
  ])('is not remarked on when it $name', async ({ input }) => {
    serve(nih, {
      projects: [
        fundedRow(1001, 10, { organization: organization('GULLHAVEN COLLEGE', '1') }),
        fundedRow(1002, 10, { organization: organization('GULLHAVEN COLLEGE', '-1') }),
        fundedRow(1003, 10, { organization: organization('LAKEHOLLOW COLLEGE', '2') }),
      ],
    });
    const { notice, unmatched_values } = await analyze({ ...FY2024, ...input });
    expect({ notice, unmatched_values }).toEqual({ notice: undefined, unmatched_values: [] });
  });

  it('is not remarked on before the cohort is complete', async () => {
    stopClock();
    const rows = filedUnder({ 'WESTERMOOR UNIVERSITY': 1, 'UNIVERSITY OF WESTERMOOR': 1 });
    nih.projects((request) => {
      spendCall();
      return pageOf([...rows, ...fundedRows(5001, 600, 10)], request);
    });
    const answer = await analyze({ org_names: ['WESTERMOOR UNIVERSITY'] });
    expect(answer.cohort.complete).toBe(false);
    expect(answer.notice).not.toContain('WESTERMOOR');
  });
});

describe('a whole organization name', () => {
  const VA = 'VA  MEDICAL CENTER';

  it.each([
    { asked: 'VA MEDICAL CENTER', filed: VA },
    { asked: VA, filed: VA },
    { asked: 'va medical center', filed: 'VA MEDICAL  CENTER' },
    { asked: 'GULLHAVEN', filed: 'GULLHAVEN ' },
    { asked: 'Gullhaven  College', filed: 'GULLHAVEN COLLEGE' },
  ])('$asked finds "$filed", whose spaces rows here do not show', async ({ asked, filed }) => {
    serve(nih, {
      projects: [
        fundedRow(1001, 10, { organization: organization(filed, '1') }),
        fundedRow(1002, 10, { organization: organization('PROVIDENCE VA  MEDICAL CENTER', '2') }),
      ],
    });
    const answer = await analyze({ ...FY2024, org_match: 'exact', org_names: [asked] });
    expect(answer.totals?.award_years).toBe(1);
    expect(answer.unmatched_values).toEqual([]);
    expect(answer.notice).toBeUndefined();
    // Reported as it was asked for, and not in every spelling it was sent in.
    expect(answer.cohort.filters).toContainEqual({ filter: 'org_names', values: [asked] });
  });
});

describe('a year without spending categories', () => {
  const missing = (years: string) =>
    `This set holds no award from ${years}. NIH assigns spending categories to its own awards only, from FY2008, after the year has closed, so an empty year can be missing data and not zero funding.`;

  it.each([
    { name: 'one', fiscal_years: [2023, 2024], says: missing('FY2023') },
    { name: 'two', fiscal_years: [2022, 2023, 2024], says: missing('FY2022 or FY2023') },
  ])('is named: $name', async ({ fiscal_years, says }) => {
    nih.projects([fundedRow(1001, 10)]);
    expectNotice(await analyze({ fiscal_years, spending_categories: ['132'] }), says);
  });

  it('is not remarked on when no category was asked for', async () => {
    nih.projects([fundedRow(1001, 10)]);
    expect((await analyze({ fiscal_years: [2023, 2024] })).notice).toBeUndefined();
  });
});

describe('agency_role funding', () => {
  it('says whose money the totals are', async () => {
    nih.projects([fundedRow(1001, 10)]);
    expectNotice(
      await analyze({ agencies: ['NCI'], agency_role: 'funding' }),
      'Totals are whole awards. For what each IC paid, read the funding_ic breakdown.',
    );
  });
});

describe('counts above their cap', () => {
  it('are named with what they were served as', async () => {
    nih.projects([fundedRow(1001, 10)]);
    const answer = await analyze({ ...FY2024, fact_limit: 501, group_limit: 9999 });
    expect(answer.clamped).toEqual([
      { applied: 500, input: 'group_limit', requested: 9999 },
      { applied: 500, input: 'fact_limit', requested: 501 },
    ]);
    expect(answer.notice).toMatch(/group_limit 9999\b.*\b500\b.*fact_limit 501\b.*\b500\b/);
    expect(answer.text).toContain(`> ${answer.notice}`);
    expect(answer.text).toContain('group_limit: 9999 requested, 500 applied');
  });

  it('are not remarked on at the cap', async () => {
    nih.projects([fundedRow(1001, 10)]);
    const answer = await analyze({ ...FY2024, fact_limit: 500, group_limit: 500 });
    expect(answer.clamped).toEqual([]);
    expect(answer.notice).toBeUndefined();
  });
});

describe('several at once', () => {
  it('are joined into one notice that leaves none out', async () => {
    stopClock();
    nih.projects([
      subprojectRow(2001, 10, { fiscal_year: 2027, multiyear_award_flag: 'Y' }),
      subprojectRow(2002, null, { fiscal_year: 2027 }),
    ]);
    const answer = await analyze({
      agencies: ['NCI'],
      agency_role: 'funding',
      fiscal_years: [2023, 2027],
      org_names: ['GULLHAVEN'],
      spending_categories: ['132'],
      text: "Crohn's",
      text_operator: 'or',
    });
    expect(answer.notice).toMatch(
      /^Nothing in this set .* RePORTER takes a word .* This set holds no/,
    );
    expectNotice(
      answer,
      'Nothing in this set matches "GULLHAVEN". Any other filter may have left its awards out. Otherwise check the spelling, and for an organization search one distinctive word of its name alone.',
      "RePORTER takes a word with 's and the same word without it for two different ones, and text has only the first. To cover both forms of Crohn's, add Crohn to text.",
      'This set holds no award from FY2023. NIH assigns spending categories to its own awards only, from FY2008, after the year has closed, so an empty year can be missing data and not zero funding.',
      "FY2027 is still being awarded, so it isn't comparable with earlier years.",
      '1 award-year carries no published amount and is not in the total.',
      "1 award-year, with $10 of the total, is a multi-year award: one amount pays for the whole budget period and is booked in one fiscal year. Each group's part is in multiyear_award_amount. Set it apart before comparing years.",
      "2 subprojects matched where their parent award didn't, and are counted in place of their parents.",
      "NIH's amounts for a center's subprojects can add up to more than the center's own award.",
      'Totals are whole awards. For what each IC paid, read the funding_ic breakdown.',
    );
  });

  it('go with a cohort that matched nothing', async () => {
    nih.projects([]);
    expectNotice(
      await analyze({ ...FY2024, org_names: ['GULLHAVEN'] }),
      'No award-years matched. Drop the narrowest filter and call nihreporter_analyze_funding again.',
      'Nothing in this set matches "GULLHAVEN". Any other filter may have left its awards out. Otherwise check the spelling, and for an organization search one distinctive word of its name alone.',
    );
  });
});

describe('a grant number without its activity code', () => {
  it('is totalled as the one grant that has it, and the reading is reported', async () => {
    nih.projects([
      fundedRow(1001, 10, { core_project_num: 'R01CA090001' }),
      fundedRow(1002, 20, { core_project_num: 'R01CA090001' }),
    ]);
    const answer = await analyze({ project_nums: ['CA90001'] });
    expect(nih.requests.map(({ body }) => body.criteria)).toEqual([
      { exclude_subprojects: true, project_nums: ['CA090001'] },
      { exclude_subprojects: true, project_nums: ['R01CA090001'] },
    ]);
    expect(answer.totals?.total_award_amount).toBe(30);
    expect(answer.cohort.filters).toContainEqual({
      filter: 'project_nums',
      values: ['R01CA090001'],
    });
    const note =
      'RePORTER holds one grant under CA090001. The serial number 90001 was filled to six digits, as 090001. If it had lost a digit, the grant meant is another one.';
    expect(answer.code_resolution).toEqual([
      {
        input: 'project_nums',
        value: 'CA90001',
        sent_as: 'R01CA090001',
        status: 'unlisted_confirmed',
        note,
      },
    ]);
    expect(answer.text).toContain(note);
  });

  it('that no grant has totals nothing, and never every award', async () => {
    nih.projects([]);
    const answer = await analyze({ project_nums: ['CA900009'] });
    expect(nih.requests.at(-1)?.body.criteria).toEqual({
      exclude_subprojects: true,
      project_nums: ['CA900009'],
    });
    expect(answer.unmatched_values).toEqual([{ filter: 'project_nums', value: 'CA900009' }]);
    expect(answer.cohort.matched_rows).toBe(0);
  });
});

describe('codes that were rewritten', () => {
  it('are reported beside the answer', async () => {
    nih.projects([fundedRow(1001, 10)]);
    const answer = await analyze({ agencies: ['CA'] });
    expect(answer.code_resolution).toMatchObject([
      { input: 'agencies', sent_as: 'NCI', status: 'normalized', value: 'CA' },
    ]);
    expect(answer.cohort.filters).toContainEqual({ filter: 'agencies', values: ['NCI'] });
    expect(answer.text).toContain('agencies: "CA" sent as "NCI" (normalized)');
  });
});

describe('base contract numbers in project_nums', () => {
  it('totals all award-years under one base contract as projects: 1 and expands 5-digit N contracts', async () => {
    serve(nih, {
      projects: [
        contractYear(1001, 'HHSN263201200031I-01', 2013, { award_amount: 100_000 }),
        contractYear(1002, '263201200031I-0-27100001-1', 2017, { award_amount: 250_000 }),
        contractYear(1003, 'N01HC95160-16-0-0', 2007, {
          award_amount: 50_000,
          core_project_num: 'N01HC95160-',
        }),
        contractYear(1004, 'N01HC95160-27-0-1', 2015, {
          award_amount: 75_000,
          core_project_num: 'N01HC95160-',
        }),
      ],
    });
    const answer = await analyze({ project_nums: ['HHSN263201200031I', 'N01HC95160'] });
    expect(answer.totals).toMatchObject({
      award_years: 4,
      projects: 2,
      total_award_amount: 475_000,
    });
    expect(answer.unmatched_values).toEqual([]);
    expect(answer.notice).toBeUndefined();
    expect(answer.code_resolution).toHaveLength(2);
    expect(answer.award_years.map(({ project_key }) => project_key).toSorted()).toEqual([
      '263201200031I',
      '263201200031I',
      'N01HC95160',
      'N01HC95160',
    ]);
  });

  it('keeps off-family substring hits in totals and staged rows while emitting a notice', async () => {
    serve(nih, {
      projects: [
        contractYear(1010, 'GS-10F-0050L/HHSP233201500115G', 2018, { award_amount: 80_000 }),
      ],
    });
    const answer = await analyze({ project_nums: ['HHSP233201500115G'], fact_limit: 0 });
    expect(answer.cohort).toMatchObject({ complete: true, matched_rows: 1, read_rows: 1 });
    expect(answer.staged).toMatchObject({ rows: 1 });
    expect(answer.totals).toMatchObject({
      award_years: 1,
      projects: 1,
      total_award_amount: 80_000,
    });
    expect(answer.unmatched_values).toEqual([
      { filter: 'project_nums', value: 'HHSP233201500115G' },
    ]);
    expect(answer.notice).toContain('RePORTER matches project_nums as substrings');
    expect(answer.notice).toContain('"GS-10F-0050L/HHSP233201500115G"');
  });
});
