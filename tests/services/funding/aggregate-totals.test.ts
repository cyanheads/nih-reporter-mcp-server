/**
 * @fileoverview The money rules over a whole set: which rows count, what a missing amount does, and what is
 * one project. Amounts are picked so that a plausible wrong rule gives another figure.
 * @module tests/services/funding/aggregate-totals.test
 */

import { describe, expect, it } from 'vitest';
import {
  aggregateAwards,
  countedApplIds,
  type FundingTotals,
} from '@/services/funding/aggregate-awards.js';
import type { AwardRow } from '@/services/funding/award-row.js';
import type { UpstreamProject } from '@/services/reporter/types.js';
import { award } from '../../helpers/award-rows.js';

const totalsOf = (rows: readonly AwardRow[]): FundingTotals => aggregateAwards(rows, []).totals;

/** Award-years of one grant with these amounts, one a fiscal year from 2015 on. */
const withAmounts = (...amounts: (number | null)[]): AwardRow[] =>
  amounts.map((award_amount, index) =>
    award({
      appl_id: 100 + index,
      award_amount,
      fiscal_year: 2015 + index,
      project_num: `5R01CA900001-${String(index + 1).padStart(2, '0')}`,
    }),
  );

/** A row of a multi-project center: the parent award, or a subproject when it has a `subproject_id`. */
const centerRow = (
  appl_id: number,
  project_num: string | null,
  award_amount: number | null,
  overrides: Partial<UpstreamProject> = {},
): AwardRow =>
  award({
    activity_code: 'P30',
    appl_id,
    award_amount,
    core_project_num: project_num?.slice(1, 12) ?? null,
    project_num,
    ...overrides,
  });

describe('the subproject rule', () => {
  it("counts a center once when its subprojects come with it, since the parent's amount covers them", () => {
    const rows = [
      centerRow(1, '5P30CA900010-10', 1_000_000),
      centerRow(2, '5P30CA900010-10', 400_000, { subproject_id: '0001' }),
      centerRow(3, '5P30CA900010-10', 550_000, { subproject_id: '0002' }),
    ];
    expect(totalsOf(rows)).toMatchObject({
      award_years: 1,
      median_award_amount: 1_000_000,
      projects: 1,
      subprojects_counted: 0,
      total_award_amount: 1_000_000,
    });
    expect(countedApplIds(rows)).toEqual(new Set([1]));
  });

  it('counts subprojects whose parent is not in the set', () => {
    const rows = [
      centerRow(2, '5P30CA900010-10', 400_000, { subproject_id: '0001' }),
      centerRow(3, '5P30CA900010-10', 550_000, { subproject_id: '0002' }),
    ];
    expect(totalsOf(rows)).toMatchObject({
      award_years: 2,
      projects: 1,
      subprojects_counted: 2,
      total_award_amount: 950_000,
    });
    expect(countedApplIds(rows)).toEqual(new Set([2, 3]));
  });

  it("does not let a parent cover another year's subprojects", () => {
    // Matching on the core number instead of the full award number would lose the $300,000.
    const rows = [
      centerRow(1, '5P30CA900010-10', 1_000_000, { fiscal_year: 2023 }),
      centerRow(2, '5P30CA900010-11', 300_000, { fiscal_year: 2024, subproject_id: '0001' }),
    ];
    expect(totalsOf(rows)).toMatchObject({
      award_years: 2,
      projects: 1,
      subprojects_counted: 1,
      total_award_amount: 1_300_000,
    });
  });

  it("does not let a supplement cover the base award's subprojects of the same year", () => {
    // Matching on core number and fiscal year would lose the $400,000.
    const rows = [
      centerRow(1, '3P30CA900010-10S1', 50_000, { award_type: '3' }),
      centerRow(2, '5P30CA900010-10', 400_000, { subproject_id: '0001' }),
    ];
    expect(totalsOf(rows)).toMatchObject({ subprojects_counted: 1, total_award_amount: 450_000 });
  });

  it('decides for each center on its own', () => {
    const rows = [
      centerRow(1, '5P30CA900010-10', 1_000_000),
      centerRow(2, '5P30CA900010-10', 250_000, { subproject_id: '0001' }),
      centerRow(3, '5U54CA900020-02', 70_000, { subproject_id: '0001' }),
      centerRow(4, '5U54CA900020-02', 30_000, { subproject_id: '0002' }),
    ];
    // All four would give $1,350,000, parents alone $1,000,000.
    expect(totalsOf(rows)).toMatchObject({
      award_years: 3,
      projects: 2,
      subprojects_counted: 2,
      total_award_amount: 1_100_000,
    });
    expect(countedApplIds(rows)).toEqual(new Set([1, 3, 4]));
  });

  it('leaves subprojects out under a parent with no published amount, and says the money is missing', () => {
    const rows = [
      centerRow(1, '5P30CA900010-10', null),
      centerRow(2, '5P30CA900010-10', 400_000, { subproject_id: '0001' }),
    ];
    expect(totalsOf(rows)).toMatchObject({
      award_years: 1,
      award_years_without_amount: 1,
      subprojects_counted: 0,
      total_award_amount: null,
    });
  });

  it('never takes two rows without an award number for a parent and its subproject', () => {
    const rows = [
      centerRow(1, null, 100_000),
      centerRow(2, null, 20_000, { subproject_id: '0001' }),
      centerRow(3, null, 3_000, { subproject_id: '0002' }),
    ];
    expect(totalsOf(rows)).toMatchObject({
      award_years: 3,
      projects: 3,
      subprojects_counted: 2,
      total_award_amount: 123_000,
    });
  });

  it('takes a row whose subproject id is blank for a parent', () => {
    const rows = [
      centerRow(1, '5P30CA900010-10', 1_000_000, { subproject_id: ' ' }),
      centerRow(2, ' 5P30CA900010-10', 400_000, { subproject_id: '0001' }),
    ];
    expect(totalsOf(rows)).toMatchObject({ award_years: 1, total_award_amount: 1_000_000 });
  });

  it('applies to breakdowns as it does to totals', () => {
    const rows = [
      centerRow(1, '5P30CA900010-10', 1_000_000),
      centerRow(2, '5P30CA900010-10', 400_000, {
        organization: { org_ipf_code: '9900002', org_name: 'HOLLOWMERE COLLEGE' },
        subproject_id: '0001',
      }),
    ];
    const [byOrganization] = aggregateAwards(rows, ['organization']).breakdowns;
    expect(byOrganization?.groups.map((group) => [group.key, group.total_award_amount])).toEqual([
      ['9900001', 1_000_000],
    ]);
  });
});

describe('totals', () => {
  it('reports an empty set as zero rows and unknown money', () => {
    expect(totalsOf([])).toEqual({
      active_award_amount: null,
      active_award_years: 0,
      award_years: 0,
      award_years_without_amount: 0,
      first_fiscal_year: null,
      last_fiscal_year: null,
      median_award_amount: null,
      projects: 0,
      subprojects_counted: 0,
      total_award_amount: null,
    });
  });

  it('gives every figure of a mixed set', () => {
    const rows = [
      award({ appl_id: 11, award_amount: 400_000, fiscal_year: 2024, is_active: true }),
      award({ appl_id: 12, award_amount: 300_000, fiscal_year: 2022, is_active: false }),
      award({ appl_id: 13, award_amount: null, fiscal_year: 2021, is_active: null }),
      award({
        appl_id: 14,
        award_amount: 80_000,
        core_project_num: 'P30CA900010',
        fiscal_year: 2023,
        is_active: true,
        project_num: '5P30CA900010-10',
        subproject_id: '0007',
      }),
    ];
    expect(totalsOf(rows)).toEqual({
      active_award_amount: 480_000,
      active_award_years: 2,
      award_years: 4,
      award_years_without_amount: 1,
      first_fiscal_year: 2021,
      last_fiscal_year: 2024,
      median_award_amount: 300_000,
      projects: 2,
      subprojects_counted: 1,
      total_award_amount: 780_000,
    });
  });

  it('leaves missing amounts out of the sum and the median, and counts them', () => {
    // Read as zero, the null would pull the median down to $100,000.
    expect(totalsOf(withAmounts(100_000, null, 300_000))).toMatchObject({
      award_years: 3,
      award_years_without_amount: 1,
      median_award_amount: 200_000,
      total_award_amount: 400_000,
    });
  });

  it('gives null and not 0 when no row has an amount', () => {
    expect(totalsOf(withAmounts(null, null))).toMatchObject({
      award_years: 2,
      award_years_without_amount: 2,
      median_award_amount: null,
      total_award_amount: null,
    });
  });

  it('counts a $1 placeholder as published', () => {
    expect(totalsOf(withAmounts(1, 99))).toMatchObject({
      award_years_without_amount: 0,
      median_award_amount: 50,
      total_award_amount: 100,
    });
  });

  it('counts $0 as published, unlike a missing amount', () => {
    expect(totalsOf(withAmounts(0, null))).toMatchObject({
      award_years: 2,
      award_years_without_amount: 1,
      median_award_amount: 0,
      total_award_amount: 0,
    });
  });

  it.each([
    { what: 'the only one', amounts: [250_000], median: 250_000 },
    // As text these sort 1000, 20, 900.
    {
      what: 'the middle of an odd count, in numeric order',
      amounts: [900, 1_000, 20],
      median: 900,
    },
    { what: 'the mean of the middle two', amounts: [1_000, 100, 400, 200], median: 300 },
    { what: 'half a dollar when the middle two are odd', amounts: [101, 100], median: 100.5 },
  ])('takes as median $what', ({ amounts, median }) => {
    expect(totalsOf(withAmounts(...amounts)).median_award_amount).toBe(median);
  });

  it('takes the median per award-year and not per project', () => {
    const rows = [
      ...withAmounts(100, 100, 100),
      award({ appl_id: 200, award_amount: 1_000, core_project_num: 'R01CA900002' }),
    ];
    // Per project the amounts would be 300 and 1,000, and the median 650.
    expect(totalsOf(rows)).toMatchObject({ median_award_amount: 100, projects: 2 });
  });

  it('counts a supplement as an award-year of its own on the same project', () => {
    const rows = [
      award({ appl_id: 1, award_amount: 400_000, award_type: '5', project_num: '5R01CA900001-03' }),
      award({
        appl_id: 2,
        award_amount: 50_000,
        award_type: '3',
        project_num: '3R01CA900001-03S1',
      }),
    ];
    expect(totalsOf(rows)).toMatchObject({
      award_years: 2,
      projects: 1,
      total_award_amount: 450_000,
    });
  });

  it('counts a repeated appl_id once', () => {
    const [row] = withAmounts(400_000) as [AwardRow];
    expect(totalsOf([row, { ...row }, row])).toMatchObject({
      award_years: 1,
      median_award_amount: 400_000,
      total_award_amount: 400_000,
    });
  });

  it('counts one of two versions of the same award-year, the same one whichever comes first', () => {
    const before = award({ appl_id: 5, award_amount: 400_000 });
    const after = award({ appl_id: 5, award_amount: 425_000 });
    const totals = totalsOf([before, after]);
    expect(totals.award_years).toBe(1);
    expect([400_000, 425_000]).toContain(totals.total_award_amount);
    expect(totalsOf([after, before])).toEqual(totals);
  });

  it('finds the first and last year wherever they stand', () => {
    const rows = [2019, 2024, 1998, 2021].map((fiscal_year, index) =>
      award({ appl_id: index + 1, fiscal_year }),
    );
    expect(totalsOf(rows)).toMatchObject({ first_fiscal_year: 1998, last_fiscal_year: 2024 });
    expect(totalsOf(rows.slice(0, 1))).toMatchObject({
      first_fiscal_year: 2019,
      last_fiscal_year: 2019,
    });
  });
});

describe('active awards', () => {
  it('has no active amount when nothing is active', () => {
    const rows = [
      award({ appl_id: 1, award_amount: 300_000, is_active: false }),
      award({ appl_id: 2, award_amount: 200_000, is_active: null }),
    ];
    expect(totalsOf(rows)).toMatchObject({ active_award_amount: null, active_award_years: 0 });
  });

  it('counts active rows that have no amount without inventing one', () => {
    const rows = [
      award({ appl_id: 1, award_amount: null, is_active: true }),
      award({ appl_id: 2, award_amount: null, is_active: true }),
      award({ appl_id: 3, award_amount: 90_000, is_active: false }),
    ];
    expect(totalsOf(rows)).toMatchObject({
      active_award_amount: null,
      active_award_years: 2,
      total_award_amount: 90_000,
    });
  });

  it('counts every active row of one project, across fiscal years', () => {
    const rows = [
      award({ appl_id: 1, award_amount: 400_000, fiscal_year: 2024, is_active: true }),
      award({ appl_id: 2, award_amount: 50_000, fiscal_year: 2023, is_active: true }),
      award({ appl_id: 3, award_amount: 300_000, fiscal_year: 2023, is_active: false }),
      award({ appl_id: 4, award_amount: 10_000, fiscal_year: 2022, is_active: null }),
    ];
    expect(totalsOf(rows)).toMatchObject({
      active_award_amount: 450_000,
      active_award_years: 2,
      projects: 1,
      total_award_amount: 760_000,
    });
  });

  it('leaves out an active subproject that its parent covers', () => {
    const rows = [
      centerRow(1, '5P30CA900010-10', 1_000_000, { is_active: true }),
      centerRow(2, '5P30CA900010-10', 400_000, { is_active: true, subproject_id: '0001' }),
    ];
    expect(totalsOf(rows)).toMatchObject({ active_award_amount: 1_000_000, active_award_years: 1 });
  });
});

describe('distinct projects', () => {
  it('counts a grant once over all its years', () => {
    expect(totalsOf(withAmounts(1, 2, 3, 4))).toMatchObject({ award_years: 4, projects: 1 });
  });

  it('counts two contracts that share a "core" number as two', () => {
    const rows = [
      award({ appl_id: 1, core_project_num: 'HHSN9990', project_num: '75N99900D00001-0-1' }),
      award({ appl_id: 2, core_project_num: 'HHSN9990', project_num: '75N99900D00002-0-1' }),
    ];
    expect(totalsOf(rows).projects).toBe(2);
  });

  it('counts each row with neither number as a project of its own', () => {
    const rows = [1, 2, 3].map((appl_id) =>
      award({ appl_id, core_project_num: null, project_num: null }),
    );
    expect(totalsOf(rows).projects).toBe(3);
  });
});
