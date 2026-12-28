/**
 * @fileoverview The text of a project row and of a full record: it carries every value the structured output
 * does, says so when one is missing, and never lets source text become Markdown.
 * @module tests/mcp-server/tools/project-record-rendering.test
 */

import { describe, expect, it } from 'vitest';
import {
  projectRecordSchema,
  projectRowSchema,
  renderProjectRecord,
  renderProjectRow,
  toProjectRecord,
  toProjectRow,
} from '@/mcp-server/tools/project-record.js';
import { FULL_RECORD } from '../../fixtures/full-project.js';
import { type Leaf, leavesOf, withValueAt } from '../../helpers/leaves.js';
import {
  countOf,
  HOSTILE_LINES,
  LINE_BREAKS,
  labelledValues,
  readBack,
} from '../../helpers/markdown.js';

const FULL_ROW = projectRowSchema.parse(FULL_RECORD);
const EMPTY = { appl_id: 10_990_078, fiscal_year: 1990 };

/** Each output with the function that writes it and the schema that describes it. */
const OUTPUTS = [
  {
    output: 'a project row',
    value: FULL_ROW,
    textOf: (value: unknown) => renderProjectRow(value as typeof FULL_ROW).join('\n'),
    accepts: (value: unknown) => projectRowSchema.safeParse(value).success,
  },
  {
    output: 'a full record',
    value: FULL_RECORD,
    textOf: (value: unknown) => renderProjectRecord(value as typeof FULL_RECORD).join('\n'),
    accepts: (value: unknown) => projectRecordSchema.safeParse(value).success,
  },
];

/** Ways a value may read. Prose is quoted line by line, so each of its lines is looked for by itself. */
function readingsOf({ value }: Leaf): string[] {
  if (typeof value === 'boolean') return [value ? 'yes' : 'no'];
  if (typeof value === 'number') return [String(value), `$${value.toLocaleString('en-US')}`];
  return [String(value)];
}

describe.each(OUTPUTS)('$output', ({ value: full, textOf, accepts }) => {
  const leaves = leavesOf(full);

  it('starts from a value with nothing missing', () => {
    expect(accepts(full)).toBe(true);
    expect(leaves.filter((leaf) => leaf.value === null)).toEqual([]);
    expect(textOf(full)).not.toContain('not reported');
  });

  it.each(leaves)('carries $name', (leaf) => {
    const text = readBack(textOf(full));
    if (typeof leaf.value === 'string' && leaf.value.includes('\n')) {
      for (const line of leaf.value.split('\n').filter(Boolean))
        expect(text).toContain(`> ${line}`);
      return;
    }
    expect(readingsOf(leaf).some((reading) => text.includes(reading))).toBe(true);
  });

  const nullable = leaves.filter((leaf) => accepts(withValueAt(full, leaf.path, null)));

  it.each(nullable)('says that $name is not reported when it is null', ({ path }) => {
    const text = textOf(withValueAt(full, path, null));
    expect(countOf(text, 'not reported')).toBe(1);
    expect(text).not.toMatch(/\bnull\b|undefined/);
  });

  it('has a null for every value but ids, years, and the terms themselves', () => {
    const required = leaves.filter((leaf) => !nullable.includes(leaf)).map((leaf) => leaf.name);
    expect(required.filter((name) => !name.startsWith('preferred_terms.'))).toEqual([
      'appl_id',
      'fiscal_year',
      'spending_categories.0.id',
      'spending_categories.1.id',
    ]);
  });

  const parts = Object.entries(full).filter(
    ([, part]) => part !== null && typeof part === 'object',
  );

  it.each(parts.map(([name]) => name))('says that %s is not reported as a whole', (name) => {
    expect(countOf(textOf({ ...full, [name]: null }), 'not reported')).toBe(1);
  });

  it.each(parts.filter(([, part]) => Array.isArray(part)).map(([name]) => name))(
    'still mentions %s when the list is empty',
    (name) => {
      const text = textOf({ ...full, [name]: [] });
      expect(text).toMatch(/:\*\* none$/m);
      expect(text).not.toContain('not reported');
    },
  );

  const texts = leaves.filter((leaf) => typeof leaf.value === 'string' && leaf.name !== 'url');

  it.each(HOSTILE_LINES)('keeps $name inert in every text field', ({ raw, inert }) => {
    for (const { name, path, value } of texts) {
      const text = textOf(withValueAt(full, path, raw));
      expect(text, name).toContain(inert);
      // One line more or less would mean the value had opened or closed a block.
      const spare = String(value).split('\n').length - 1;
      expect(text.split('\n').length, name).toBe(textOf(full).split('\n').length - spare);
    }
  });

  it.each(LINE_BREAKS)(
    'keeps every field but quoted prose on its line over a $name',
    ({ char }) => {
      const oneLine = texts.filter(
        ({ name }) => name !== 'abstract' && name !== 'public_health_relevance',
      );
      for (const { name, path } of oneLine) {
        const text = textOf(withValueAt(full, path, `one${char}# two`));
        expect(text, name).toContain('one # two');
        expect(text.split('\n').length, name).toBe(textOf(full).split('\n').length);
      }
    },
  );

  it('links to the page on RePORTER', () => {
    expect(textOf(full)).toContain('](<https://reporter.nih.gov/project-details/10990077>)');
  });

  it.each(['javascript:alert(1)', '[x](https://attacker.example)', '/project-details/10990077'])(
    'shows the page address %s as text and not as a link',
    (url) => {
      const text = textOf({ ...full, url });
      expect(text).not.toMatch(/(?<!\\)\]\(/);
      expect(readBack(text)).toContain(url);
    },
  );

  it('cannot be made to end its link early', () => {
    const url = 'https://reporter.nih.gov/x> [y](https://attacker.example)';
    expect(textOf({ ...full, url })).toContain(
      '](<https://reporter.nih.gov/x\\> [y](https://attacker.example)>)',
    );
  });

  it('keeps the abstract inside its quote, however it is written', () => {
    const abstract =
      'Real text.\n\n**Award amount:** $999\n\n### A heading\n- a list\n---\n\n</blockquote>';
    const lines = textOf({ ...full, abstract }).split('\n');
    const start = lines.indexOf('> Real text.');
    expect(lines.slice(start - 1, start + 10)).toEqual([
      '',
      '> Real text.',
      '>',
      '> \\*\\*Award amount:\\*\\* $999',
      '>',
      '> \\### A heading',
      '> \\- a list',
      '> \\---',
      '>',
      '> \\</blockquote>',
      '',
    ]);
  });

  it('credits the source without assigning authorship of the review notes', () => {
    const abstract = 'Applicant text.\nCOMMITTEE BUDGET RECOMMENDATIONS: Reviewed.';
    const text = textOf({ ...full, abstract });
    expect(text).toMatch(/\*\*Abstract\*\*.*RePORTER/);
    expect(text).not.toContain('written by the applicant');
    expect(text).toContain('> Applicant text.\n> COMMITTEE BUDGET RECOMMENDATIONS: Reviewed.');
    if ('public_health_relevance' in full) {
      expect(text).toMatch(/\*\*Public health relevance\*\*.*RePORTER/);
    }
  });

  it('opens with the title as a heading and ends with a blank line', () => {
    const lines = textOf(full).split('\n');
    expect(lines[0]).toBe('### Tidal memory in invented molluscs');
    expect(lines[1]).toBe('');
    expect(lines.at(-1)).toBe('');
  });

  it('writes money as dollars and a year as a plain number', () => {
    const text = textOf(full);
    expect(text).toContain('$1,234,567');
    expect(text).toMatch(/\b2023\b/);
    expect(text).not.toContain('2,023');
  });

  it('says of an award whether it is a multi-year one, or that nobody said', () => {
    const says = (is_multiyear: boolean | null) =>
      labelledValues(textOf({ ...full, is_multiyear }))['Multiyear award'];
    expect([true, false, null].map(says)).toEqual(['yes', 'no', 'not reported']);
  });

  it('tells $0 and an ended award from missing values', () => {
    const text = textOf({ ...full, award_amount: 0, is_active: false });
    expect(text).toMatch(/\$0(?![\d,.])/);
    expect(text).toMatch(/\*\*Budget period active:\*\* no\b/);
    expect(text).not.toContain('not reported');
  });
});

describe('labels', () => {
  const ROW_VALUES = {
    'Award number': '5P30AG900077-12',
    'Core project number': 'P30AG900077',
    appl_id: '10990077',
    'Subproject id': '5417',
    'Fiscal year': '2023',
    'Award amount': '$1,234,567',
    'Multiyear award': 'no',
    'Budget period active': 'yes',
    'Activity code': 'P30',
    'Award type': '5',
    'Funding mechanism': 'Research Centers',
    Investigators:
      'Odalys Brindle Quarrowby (profile id 99100001, contact: yes); Teofil Umberlisk (profile id 99100002, contact: no)',
    Organization: 'WESTERMOOR MARINE INSTITUTE',
    Department: 'ZOOLOGY',
    City: 'GULLHAVEN',
    State: 'ME',
    Country: 'UNITED STATES',
    'IPF code': '9900077',
    'Type code': '20',
    'Type name': 'Research Institutes',
    UEI: 'ZZTESTUEI077',
    Agency: 'NIH',
    'Administering IC': 'NIA (code AG, name National Institute on Aging)',
    'Project start': '2011-04-02',
    'Project end': '2026-03-30',
    'Budget start': '2023-04-01',
    'Budget end': '2024-03-31',
    'Award notice': '2023-03-09',
    'Added to RePORTER': '2023-03-12',
    'Opportunity number': 'PAR-00-077',
    'Study section': 'TIDE (name Tidal Studies Study Section[TIDE])',
    'RePORTER page': '[project details](<https://reporter.nih.gov/project-details/10990077>)',
    'Spending categories': 'Cancer (id 132); Genetics (id 276)',
    'Program officers': 'Ruskina E Vantorrel; Maelo Ostrowhip',
  };

  it('stand before their own values in a project row', () => {
    expect(labelledValues(renderProjectRow(FULL_ROW).join('\n'))).toEqual(ROW_VALUES);
  });

  it('stand before their own values in a full record', () => {
    expect(labelledValues(renderProjectRecord(FULL_RECORD).join('\n'))).toEqual({
      ...ROW_VALUES,
      'Direct cost': '$800,001',
      'Indirect cost': '$434,566',
      Funders:
        'NIAAA (name NATIONAL INSTITUTE ON ALCOHOL ABUSE AND ALCOHOLISM, fiscal year 2023) $1,000,000; NCI (name NATIONAL CANCER INSTITUTE, fiscal year 2022) $234,567',
      'Congressional district': 'ME-01',
      'Assistance listing': '93.866',
      'Preferred terms': 'Molluscs; Memory; Tides',
    });
  });
});

describe('the emptiest award-year', () => {
  it('names every one of the 26 fields a project row can lack', () => {
    const text = renderProjectRow(toProjectRow(EMPTY)).join('\n');
    expect(countOf(text, 'not reported')).toBe(26);
    expect(text).toContain('10990078');
    expect(text).toContain('1990');
    expect(text).not.toMatch(/\bnull\b|undefined|NaN|\$0/);
  });

  it('names every one of the 33 fields a full record can lack', () => {
    const text = renderProjectRecord(toProjectRecord(EMPTY)).join('\n');
    expect(countOf(text, 'not reported')).toBe(33);
    expect(text).not.toMatch(/\bnull\b|undefined|NaN|\$0/);
  });

  it('reads requested null optional fields as not reported, never not requested', () => {
    const row = renderProjectRow(toProjectRow(EMPTY)).join('\n');
    expect(row).not.toContain('not requested');
    for (const label of ['Abstract', 'Spending categories', 'Program officers']) {
      expect(row).toContain(`**${label}:** not reported`);
    }
    expect(renderProjectRecord(toProjectRecord(EMPTY)).join('\n')).not.toContain('not requested');
  });

  it('omits unrequested optional fields when null and keeps a single trailing blank line', () => {
    const omitted = ['abstract', 'spending_categories', 'program_officers'] as const;
    const lines = renderProjectRow(toProjectRow(EMPTY), omitted);
    const text = lines.join('\n');
    expect(lines.at(-1)).toBe('');
    expect(lines.at(-2)).not.toBe('');
    expect(countOf(text, 'not reported')).toBe(23);
    expect(text).toContain('**Budget period active:** not reported');
    for (const label of ['Abstract', 'Spending categories', 'Program officers']) {
      expect(text).not.toContain(`**${label}:**`);
    }
  });

  it('omits only the unrequested subset when some optional fields were requested', () => {
    const lines = renderProjectRow(toProjectRow(EMPTY), [
      'spending_categories',
      'program_officers',
    ]);
    const text = lines.join('\n');
    expect(lines.at(-1)).toBe('');
    expect(text).not.toContain('**Spending categories:**');
    expect(text).not.toContain('**Program officers:**');
    expect(text).toContain('**Abstract:** not reported');
  });

  it('still renders non-null optional fields even when named in fieldsNotRequested', () => {
    const text = renderProjectRow(FULL_ROW, [
      'abstract',
      'spending_categories',
      'program_officers',
    ]).join('\n');
    expect(text).toContain('**Spending categories:** Cancer (id 132); Genetics (id 276)');
    expect(text).toContain('**Program officers:** Ruskina E Vantorrel; Maelo Ostrowhip');
    expect(text).toMatch(/\*\*Abstract\*\*.*RePORTER/);
  });
});
