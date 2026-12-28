/**
 * @fileoverview Totals, breakdowns, and award-year rows on both surfaces: what their schemas accept, how a
 * long breakdown is cut, and that the rendered text carries every value.
 * @module tests/mcp-server/tools/funding-output.test
 */

import { describe, expect, it } from 'vitest';
import {
  awardRowSchema,
  type BreakdownOutput,
  breakdownSchema,
  fundingTotalsSchema,
  limitBreakdown,
  renderAwardRows,
  renderBreakdown,
  renderTotals,
} from '@/mcp-server/tools/funding-output.js';
import {
  aggregateAwards,
  type Breakdown,
  DIMENSIONS,
  type FundingGroup,
  type FundingTotals,
} from '@/services/funding/aggregate-awards.js';
import { toAwardRow } from '@/services/funding/award-row.js';
import { UpstreamProjectSchema } from '@/services/reporter/reporter-schemas.js';
import { FULL_SOURCE_ROW } from '../../fixtures/full-project.js';
import { award } from '../../helpers/award-rows.js';
import {
  cellsOf,
  countOf,
  HOSTILE_LINES,
  LINE_BREAKS,
  labelledValues,
} from '../../helpers/markdown.js';

const FULL_ROW = toAwardRow(UpstreamProjectSchema.parse(FULL_SOURCE_ROW));
const EMPTY_ROW = toAwardRow({ appl_id: 10_990_078, fiscal_year: 1990 });

/** Figures no two of which look alike once written out. */
const FULL_TOTALS: FundingTotals = {
  active_award_amount: 2_345_678,
  active_award_years: 11,
  award_amount_spread: { min: 1_234, p25: 123_456, p75: 456_789.5, max: 987_654 },
  award_years: 41,
  award_years_without_amount: 3,
  first_fiscal_year: 1998,
  last_fiscal_year: 2024,
  median_award_amount: 234_567.5,
  multiyear_award_amount: 3_456_789,
  multiyear_award_years: 5,
  multiyear_unknown_award_years: 13,
  projects: 29,
  subprojects_counted: 7,
  total_award_amount: 12_345_678,
};

const EMPTY_TOTALS = aggregateAwards([], []).totals;

const group = (key: string | null, overrides: Partial<FundingGroup> = {}): FundingGroup => ({
  award_amount_spread: { min: 100, p25: 100, p75: 100, max: 100 },
  award_years: 1,
  award_years_without_amount: 0,
  key,
  label: null,
  median_award_amount: 100,
  multiyear_award_amount: null,
  multiyear_award_years: 0,
  projects: 1,
  total_award_amount: 100,
  ...overrides,
});

const breakdownOf = (dimension: Breakdown['dimension'], ...groups: FundingGroup[]): Breakdown => ({
  counts_overlap: false,
  dimension,
  groups,
});

const textOf = (lines: readonly string[]) => lines.join('\n');

describe('totals schema', () => {
  it('accepts the fullest and the emptiest totals', () => {
    expect(fundingTotalsSchema.parse(FULL_TOTALS)).toEqual(FULL_TOTALS);
    expect(fundingTotalsSchema.parse(EMPTY_TOTALS)).toEqual(EMPTY_TOTALS);
  });

  it('takes null for the figures a set can lack, and for no count but that of multi-year awards', () => {
    const nullable = Object.keys(FULL_TOTALS).filter(
      (figure) => fundingTotalsSchema.safeParse({ ...FULL_TOTALS, [figure]: null }).success,
    );
    expect(nullable.sort()).toEqual([
      'active_award_amount',
      'award_amount_spread',
      'first_fiscal_year',
      'last_fiscal_year',
      'median_award_amount',
      'multiyear_award_amount',
      'multiyear_award_years',
      'total_award_amount',
    ]);
  });

  it.each(Object.keys(FULL_TOTALS))('requires %s', (figure) => {
    const { [figure as keyof FundingTotals]: _dropped, ...rest } = FULL_TOTALS;
    expect(fundingTotalsSchema.safeParse(rest).success).toBe(false);
  });
});

describe('breakdown schema', () => {
  it.each(DIMENSIONS)('accepts a breakdown by %s, null group included', (dimension) => {
    const [breakdown] = aggregateAwards([FULL_ROW, EMPTY_ROW], [dimension]).breakdowns;
    const output = limitBreakdown(breakdown as Breakdown, 25);
    expect(breakdownSchema.parse(output)).toEqual(output);
  });

  it.each(Object.keys(group('R01')))('requires %s of a group', (figure) => {
    const { [figure as keyof FundingGroup]: _dropped, ...rest } = group('R01');
    const output = { ...limitBreakdown(breakdownOf('activity_code'), 5), groups: [rest] };
    expect(breakdownSchema.safeParse(output).success).toBe(false);
  });

  it('refuses a dimension it does not know', () => {
    const output = { ...limitBreakdown(breakdownOf('fiscal_year'), 5), dimension: 'zip_code' };
    expect(breakdownSchema.safeParse(output).success).toBe(false);
  });
});

/** Every staged column with a value of another type, and whether a null may stand in it. */
const AWARD_COLUMNS = [
  { name: 'appl_id', nullable: false, mistyped: '10990077' },
  { name: 'project_key', nullable: false, mistyped: 900_077 },
  { name: 'core_project_num', nullable: true, mistyped: 900_077 },
  { name: 'project_num', nullable: true, mistyped: 900_077 },
  { name: 'subproject_id', nullable: true, mistyped: 5_417 },
  { name: 'title', nullable: true, mistyped: 1 },
  { name: 'fiscal_year', nullable: false, mistyped: 2023.5 },
  { name: 'agency_code', nullable: true, mistyped: 1 },
  { name: 'administering_ic', nullable: true, mistyped: 1 },
  { name: 'administering_ic_code', nullable: true, mistyped: 1 },
  { name: 'activity_code', nullable: true, mistyped: 1 },
  { name: 'award_type', nullable: true, mistyped: 5 },
  { name: 'funding_mechanism', nullable: true, mistyped: 1 },
  { name: 'opportunity_number', nullable: true, mistyped: 1 },
  { name: 'study_section', nullable: true, mistyped: 1 },
  { name: 'study_section_name', nullable: true, mistyped: 1 },
  { name: 'org_name', nullable: true, mistyped: 1 },
  { name: 'org_ipf_code', nullable: true, mistyped: 9_900_077 },
  { name: 'org_type_code', nullable: true, mistyped: 20 },
  { name: 'org_type_name', nullable: true, mistyped: 1 },
  { name: 'org_department', nullable: true, mistyped: 1 },
  { name: 'org_city', nullable: true, mistyped: 1 },
  { name: 'org_state', nullable: true, mistyped: 1 },
  { name: 'org_country', nullable: true, mistyped: 1 },
  { name: 'congressional_district', nullable: true, mistyped: 1 },
  { name: 'award_amount', nullable: true, mistyped: '1234567' },
  { name: 'direct_cost', nullable: true, mistyped: '800001' },
  { name: 'indirect_cost', nullable: true, mistyped: '434566' },
  { name: 'is_multiyear', nullable: true, mistyped: 'N' },
  { name: 'is_active', nullable: true, mistyped: 'true' },
  { name: 'project_start', nullable: true, mistyped: 20_110_402 },
  { name: 'project_end', nullable: true, mistyped: 20_260_330 },
  { name: 'budget_start', nullable: true, mistyped: 20_230_401 },
  { name: 'budget_end', nullable: true, mistyped: 20_240_331 },
  { name: 'award_notice_date', nullable: true, mistyped: 20_230_309 },
  { name: 'date_added', nullable: true, mistyped: 20_230_312 },
] as const;

describe('award row schema', () => {
  const { funders: _funders, ...columns } = FULL_ROW;

  it('accepts a mapped row and keeps the columns alone', () => {
    expect(awardRowSchema.parse(FULL_ROW)).toEqual(columns);
    expect(Object.keys(columns).sort()).toEqual(AWARD_COLUMNS.map(({ name }) => name).sort());
  });

  it('accepts a row that says nothing but which award-year it is', () => {
    expect(awardRowSchema.safeParse(EMPTY_ROW).success).toBe(true);
  });

  it.each(AWARD_COLUMNS)('holds $name to its type', ({ name, nullable, mistyped }) => {
    const { [name]: _dropped, ...rest } = columns;
    expect(awardRowSchema.safeParse(rest).success).toBe(false);
    expect(awardRowSchema.safeParse({ ...columns, [name]: mistyped }).success).toBe(false);
    expect(awardRowSchema.safeParse({ ...columns, [name]: null }).success).toBe(nullable);
  });

  it('takes an amount with cents', () => {
    expect(awardRowSchema.safeParse({ ...columns, award_amount: 100.5 }).success).toBe(true);
  });
});

describe('limitBreakdown', () => {
  const MULTIYEAR = { multiyear_award_amount: 40, multiyear_award_years: 1 };
  const byCode = breakdownOf('activity_code', group('R01', MULTIYEAR), group('R21'), group('P30'));
  const byYear = breakdownOf('fiscal_year', group('2021'), group('2022'), group('2023'));
  const keys = (output: BreakdownOutput) => output.groups.map(({ key }) => key);

  it('keeps the largest groups, which come first', () => {
    const output = limitBreakdown(byCode, 2);
    expect(output).toEqual({
      counts_overlap: false,
      dimension: 'activity_code',
      group_count: 3,
      groups: [group('R01', MULTIYEAR), group('R21')],
      offset: 0,
      next_offset: 2,
      shown: 2,
    });
  });

  it('keeps the latest fiscal years, still in order', () => {
    const output = limitBreakdown(byYear, 2);
    expect(keys(output)).toEqual(['2022', '2023']);
    expect(output).toMatchObject({ group_count: 3, shown: 2 });
    expect(keys(limitBreakdown(byYear, 1))).toEqual(['2023']);
  });

  it.each([
    { what: 'equal to the count', limit: 3 },
    { what: 'above the count', limit: 500 },
  ])('keeps everything at a limit $what', ({ limit }) => {
    for (const whole of [byCode, byYear]) {
      expect(limitBreakdown(whole, limit)).toEqual({
        ...whole,
        group_count: 3,
        shown: 3,
        offset: 0,
        next_offset: null,
      });
    }
  });

  it.each([
    { source: byYear, last: '2021' },
    { source: byCode, last: 'P30' },
  ])('finishes $source.dimension without repeating groups', ({ source, last }) => {
    const end = limitBreakdown(source, 2, 2);
    expect(keys(end)).toEqual([last]);
    expect(end).toMatchObject({ offset: 2, next_offset: null, group_count: 3, shown: 1 });
    for (const offset of [3, 5]) {
      expect(limitBreakdown(source, 2, offset)).toMatchObject({
        offset,
        next_offset: null,
        group_count: 3,
        shown: 0,
        groups: [],
      });
    }
  });

  it('shows none of none for an empty breakdown', () => {
    for (const dimension of ['activity_code', 'fiscal_year'] as const) {
      expect(limitBreakdown(breakdownOf(dimension), 25)).toMatchObject({
        group_count: 0,
        groups: [],
        shown: 0,
      });
    }
  });

  it('leaves the breakdown it was given whole', () => {
    limitBreakdown(byCode, 1);
    expect(byCode.groups).toHaveLength(3);
  });
});

describe('renderTotals', () => {
  it('carries every figure under its own label', () => {
    const lines = renderTotals(FULL_TOTALS);
    expect(labelledValues(textOf(lines))).toEqual({
      'Active award amount': '$2,345,678',
      'Active award-years': '11',
      'Award amount spread':
        '25th to 75th percentile $123,456 to $456,789.50; lowest to highest $1,234 to $987,654',
      'Award-years': '41, of which subprojects counted in place of a parent award: 7',
      'Award-years without a published amount': '3',
      'Award-years with no multiyear flag': '13',
      'Fiscal years': 'first 1998, last 2024',
      'Median amount per award-year': '$234,567.50',
      'Multiyear award amount': '$3,456,789',
      'Multiyear award-years': '5',
      Projects: '29',
      'Total award amount': '$12,345,678',
    });
    const medianIndex = lines.findIndex((line) => line.startsWith('- **Median amount'));
    expect(lines[medianIndex + 1]).toBe(
      '- **Award amount spread:** 25th to 75th percentile $123,456 to $456,789.50; lowest to highest $1,234 to $987,654',
    );
  });

  it('says of an empty set that its money, years, and multi-year awards are not reported, never $0', () => {
    const text = textOf(renderTotals(EMPTY_TOTALS));
    expect(countOf(text, 'not reported')).toBe(8);
    expect(text).not.toContain('$');
    expect(text).not.toMatch(/null|undefined|NaN/);
  });

  it('tells no multi-year award from an unknown number of them', () => {
    const countIn = (multiyear_award_years: number | null) =>
      labelledValues(textOf(renderTotals({ ...FULL_TOTALS, multiyear_award_years })))[
        'Multiyear award-years'
      ];
    expect(countIn(0)).toBe('0');
    expect(countIn(null)).toBe('not reported');
  });
});

describe('renderBreakdown', () => {
  const FULL_BREAKDOWN: BreakdownOutput = {
    counts_overlap: true,
    dimension: 'funding_ic',
    group_count: 63,
    offset: 0,
    next_offset: 2,
    groups: [
      {
        award_amount_spread: { min: 1_234, p25: 123_456, p75: 456_789.5, max: 987_654 },
        award_years: 41,
        award_years_without_amount: 3,
        key: 'NCI',
        label: 'National Cancer Institute',
        median_award_amount: 234_567.5,
        multiyear_award_amount: 3_456_789,
        multiyear_award_years: 5,
        projects: 29,
        total_award_amount: 12_345_678,
      },
      {
        award_amount_spread: null,
        award_years: 17,
        award_years_without_amount: 17,
        key: null,
        label: null,
        median_award_amount: null,
        multiyear_award_amount: null,
        multiyear_award_years: null,
        projects: 13,
        total_award_amount: null,
      },
    ],
    shown: 2,
  };

  it('carries every field of every group, nulls included', () => {
    const lines = renderBreakdown(FULL_BREAKDOWN);
    const [header, rule, first, second] = lines.filter((line) => line.startsWith('|'));
    expect(cellsOf(header ?? '')).toEqual([
      'Key',
      'Label',
      'Award-years',
      'Projects',
      'Without amount',
      'Total amount',
      'Median amount',
      '25th to 75th percentile',
      'Lowest to highest',
      'Multiyear award-years',
      'Multiyear amount',
    ]);
    expect(rule).toMatch(/^\|(?: -+ \|){11}$/);
    expect(cellsOf(first ?? '')).toEqual([
      'NCI',
      'National Cancer Institute',
      '41',
      '29',
      '3',
      '$12,345,678',
      '$234,567.50',
      '$123,456 to $456,789.50',
      '$1,234 to $987,654',
      '5',
      '$3,456,789',
    ]);
    // NIH left out the funder. That the group has no name is no gap in its data.
    expect(cellsOf(second ?? '')).toEqual([
      'not reported',
      'none',
      '17',
      '13',
      '17',
      'not reported',
      'not reported',
      'not reported',
      'not reported',
      'not reported',
      'not reported',
    ]);
  });

  it('names the dimension, how much of it is shown, and whether counts overlap', () => {
    const [caption = '', blank] = renderBreakdown(FULL_BREAKDOWN);
    expect(caption).toContain('funding_ic');
    expect(caption).toMatch(/\b2 of 63\b/);
    expect(caption).toMatch(/overlap: yes/i);
    expect(caption).toMatch(/offset: 0.*next offset: 2/i);
    // Without the blank line a reader takes the caption and the table for one paragraph.
    expect(blank).toBe('');
    const [separate = ''] = renderBreakdown({ ...FULL_BREAKDOWN, counts_overlap: false });
    expect(separate).toMatch(/overlap: no/i);
  });

  it('says that an empty breakdown has no groups, without an empty table', () => {
    const lines = renderBreakdown(limitBreakdown(breakdownOf('org_state'), 25));
    expect(lines[0]).toMatch(/org_state.*\b0 of 0\b/);
    expect(textOf(lines)).not.toContain('|');
  });

  it.each(HOSTILE_LINES)('keeps $name inert in a key and a label', ({ raw, inert }) => {
    const lines = renderBreakdown(
      limitBreakdown(breakdownOf('organization', group(raw, { label: raw })), 25),
    );
    const rows = lines.filter((line) => line.startsWith('|'));
    expect(rows).toHaveLength(3);
    expect(cellsOf(rows[2] ?? '')).toEqual([
      inert,
      inert,
      '1',
      '1',
      '0',
      '$100',
      '$100',
      '$100 to $100',
      '$100 to $100',
      '0',
      'not reported',
    ]);
  });

  it.each(LINE_BREAKS)('keeps its row on one line over a $name', ({ char }) => {
    const label = `one${char}| two`;
    const lines = renderBreakdown(
      limitBreakdown(breakdownOf('organization', group('1', { label })), 25),
    );
    expect(lines).toContain(
      '| 1 | one \\| two | 1 | 1 | 0 | $100 | $100 | $100 to $100 | $100 to $100 | 0 | not reported |',
    );
  });
});

describe('renderAwardRows', () => {
  it('carries every column of every row under its name', () => {
    const [header = '', rule = '', full = '', empty = ''] = renderAwardRows([FULL_ROW, EMPTY_ROW]);
    expect(rule).toMatch(/^\|(?: -+ \|){36}$/);
    const names = cellsOf(header);
    expect(Object.fromEntries(cellsOf(full).map((text, index) => [names[index], text]))).toEqual({
      activity_code: 'P30',
      administering_ic: 'NIA',
      administering_ic_code: 'AG',
      agency_code: 'NIH',
      appl_id: '10990077',
      award_amount: '$1,234,567',
      award_notice_date: '2023-03-09',
      award_type: '5',
      budget_end: '2024-03-31',
      budget_start: '2023-04-01',
      congressional_district: 'ME-01',
      core_project_num: 'P30AG900077',
      date_added: '2023-03-12',
      direct_cost: '$800,001',
      fiscal_year: '2023',
      funding_mechanism: 'Research Centers',
      indirect_cost: '$434,566',
      is_active: 'true',
      is_multiyear: 'false',
      opportunity_number: 'PAR-00-077',
      org_city: 'GULLHAVEN',
      org_country: 'UNITED STATES',
      org_department: 'ZOOLOGY',
      org_ipf_code: '9900077',
      org_name: 'WESTERMOOR MARINE INSTITUTE',
      org_state: 'ME',
      org_type_code: '20',
      org_type_name: 'Research Institutes',
      project_end: '2026-03-30',
      project_key: 'P30AG900077',
      project_num: '5P30AG900077-12',
      project_start: '2011-04-02',
      study_section: 'TIDE',
      study_section_name: 'Tidal Studies Study Section\\[TIDE\\]',
      subproject_id: '5417',
      title: 'Tidal memory in invented molluscs',
    });
    // Three columns are never null: the id, the key made from it, and the year.
    expect(cellsOf(empty)).toHaveLength(36);
    expect(cellsOf(empty).filter((text) => text !== 'not reported')).toEqual([
      '10990078',
      '10990078',
      '1990',
    ]);
  });

  it('tells $0 and false from a missing value', () => {
    const [, , row = ''] = renderAwardRows([award({ award_amount: 0, is_active: false })]);
    expect(cellsOf(row)).toEqual(expect.arrayContaining(['$0', 'false']));
    expect(row).toContain('| $0 |');
  });

  it.each(HOSTILE_LINES)('keeps $name inert in every text column', ({ raw, inert }) => {
    const text = Object.fromEntries(
      Object.entries(FULL_ROW).map(([name, value]) => [
        name,
        typeof value === 'string' ? raw : value,
      ]),
    ) as typeof FULL_ROW;
    const lines = renderAwardRows([text]);
    expect(lines).toHaveLength(4);
    const cells = cellsOf(lines[2] ?? '');
    expect(cells).toHaveLength(36);
    // Every column but the id, the year, the three costs, and the two flags holds text.
    expect(cells.filter((value) => value === inert)).toHaveLength(29);
  });

  it('writes no table at all without rows', () => {
    expect(renderAwardRows([])).toEqual([]);
  });
});

describe('every block', () => {
  it.each([
    { block: 'totals', lines: renderTotals(FULL_TOTALS) },
    { block: 'an empty total', lines: renderTotals(EMPTY_TOTALS) },
    {
      block: 'a breakdown',
      lines: renderBreakdown(limitBreakdown(breakdownOf('fiscal_year', group('2024')), 5)),
    },
    {
      block: 'an empty breakdown',
      lines: renderBreakdown(limitBreakdown(breakdownOf('fiscal_year'), 5)),
    },
    { block: 'award rows', lines: renderAwardRows([FULL_ROW]) },
  ])('ends $block with a blank line, so what follows starts afresh', ({ lines }) => {
    expect(lines.at(-1)).toBe('');
  });
});
