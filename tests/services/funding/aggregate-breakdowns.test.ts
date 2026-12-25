/**
 * @fileoverview Every dimension award-years can be broken down by: what its groups are keyed by and called,
 * the order they come in, and that their amounts add up to the total.
 * @module tests/services/funding/aggregate-breakdowns.test
 */

import { describe, expect, it } from 'vitest';
import {
  aggregateAwards,
  DIMENSIONS,
  type Dimension,
  type FundingGroup,
} from '@/services/funding/aggregate-awards.js';
import type { AwardRow } from '@/services/funding/award-row.js';
import type { UpstreamProject } from '@/services/reporter/types.js';
import { award } from '../../helpers/award-rows.js';

function groupsBy(dimension: Dimension, rows: readonly AwardRow[]): FundingGroup[] {
  const [breakdown] = aggregateAwards(rows, [dimension]).breakdowns;
  if (breakdown === undefined) throw new Error('No breakdown came back.');
  return breakdown.groups;
}

const keysBy = (dimension: Dimension, rows: readonly AwardRow[]) =>
  groupsBy(dimension, rows).map((group) => group.key);

/** Each group as its key and total, which is what most cases are about. */
const amountsBy = (dimension: Dimension, rows: readonly AwardRow[]) =>
  groupsBy(dimension, rows).map((group) => [group.key, group.total_award_amount]);

const labelsBy = (dimension: Dimension, rows: readonly AwardRow[]) =>
  Object.fromEntries(groupsBy(dimension, rows).map((group) => [String(group.key), group.label]));

/** A funder as the source lists it on a row. */
const paidBy = (abbreviation: string | null, total_cost: number | null) => ({
  abbreviation,
  total_cost,
});

interface DimensionCase {
  dimension: Dimension;
  /** The fields of a row in the group. */
  fields: Partial<UpstreamProject>;
  key: string;
  label: string | null;
  /** The fields of a row with no value for the dimension. */
  missing: Partial<UpstreamProject>;
}

const SINGLE_VALUE_DIMENSIONS: readonly DimensionCase[] = [
  {
    dimension: 'administering_ic',
    fields: { agency_ic_admin: { abbreviation: 'NIA', code: 'AG' } },
    missing: { agency_ic_admin: null },
    key: 'NIA',
    label: 'National Institute on Aging',
  },
  {
    dimension: 'activity_code',
    fields: { activity_code: 'R01' },
    missing: { activity_code: null },
    key: 'R01',
    label: 'Research Project',
  },
  {
    dimension: 'award_type',
    fields: { award_type: '3' },
    missing: { award_type: null },
    key: '3',
    label: 'Supplement',
  },
  {
    // Rows of this mechanism don't use the name the filter knows it by.
    dimension: 'funding_mechanism',
    fields: { funding_mechanism: 'R and D Contracts' },
    missing: { funding_mechanism: null },
    key: 'R and D Contracts',
    label: 'Non-SBIR/STTR Contracts',
  },
  {
    dimension: 'study_section',
    fields: { full_study_section: { name: 'Tidal Studies Study Section[TIDE]', srg_code: 'TIDE' } },
    missing: { full_study_section: null },
    key: 'TIDE',
    label: 'Tidal Studies Study Section[TIDE]',
  },
  {
    dimension: 'opportunity_number',
    fields: { opportunity_number: 'PAR-00-077' },
    missing: { opportunity_number: null },
    key: 'PAR-00-077',
    label: null,
  },
  {
    dimension: 'organization',
    fields: { organization: { org_ipf_code: '9900077', org_name: 'WESTERMOOR MARINE INSTITUTE' } },
    missing: { organization: null },
    key: '9900077',
    label: 'WESTERMOOR MARINE INSTITUTE',
  },
  {
    dimension: 'organization_type',
    fields: { organization_type: { code: '30', name: 'OVERALL MEDICAL' } },
    // A name without a code says nothing the code would.
    missing: { organization_type: { code: null, name: 'Independent Hospitals' } },
    key: '30',
    label: 'Independent hospitals',
  },
  {
    dimension: 'department',
    fields: { organization: { dept_type: 'ZOOLOGY' } },
    missing: { organization: { dept_type: null } },
    key: 'ZOOLOGY',
    label: null,
  },
  {
    dimension: 'org_state',
    fields: { organization: { org_state: 'ME' } },
    missing: { organization: { org_state: null } },
    key: 'ME',
    label: 'Maine',
  },
  {
    dimension: 'org_country',
    fields: { organization: { org_country: 'NEW ZEALAND' } },
    missing: { organization: { org_country: null } },
    key: 'NEW ZEALAND',
    label: null,
  },
];

describe('dimensions', () => {
  it('are these thirteen', () => {
    expect([...DIMENSIONS].sort()).toEqual([
      'activity_code',
      'administering_ic',
      'award_type',
      'department',
      'fiscal_year',
      'funding_ic',
      'funding_mechanism',
      'opportunity_number',
      'org_country',
      'org_state',
      'organization',
      'organization_type',
      'study_section',
    ]);
    // fiscal_year and funding_ic behave unlike the rest and have cases of their own below.
    expect(SINGLE_VALUE_DIMENSIONS).toHaveLength(DIMENSIONS.length - 2);
  });

  it.each(SINGLE_VALUE_DIMENSIONS)(
    'groups by $dimension, with a null group for rows that have none',
    ({ dimension, fields, missing, key, label }) => {
      const rows = [
        award({ appl_id: 1, award_amount: 300_000, fiscal_year: 2023, ...fields }),
        award({ appl_id: 2, award_amount: 120_000, fiscal_year: 2024, ...fields }),
        award({ appl_id: 3, award_amount: null, core_project_num: 'R01CA900002', ...fields }),
        award({ appl_id: 4, award_amount: 50_000, ...missing }),
      ];
      expect(aggregateAwards(rows, [dimension]).breakdowns).toEqual([
        {
          counts_overlap: false,
          dimension,
          groups: [
            {
              award_amount_spread: { min: 120_000, p25: 165_000, p75: 255_000, max: 300_000 },
              award_years: 3,
              award_years_without_amount: 1,
              key,
              label,
              median_award_amount: 210_000,
              multiyear_award_amount: null,
              multiyear_award_years: 0,
              projects: 2,
              total_award_amount: 420_000,
            },
            {
              award_amount_spread: { min: 50_000, p25: 50_000, p75: 50_000, max: 50_000 },
              award_years: 1,
              award_years_without_amount: 0,
              key: null,
              label: null,
              median_award_amount: 50_000,
              multiyear_award_amount: null,
              multiyear_award_years: 0,
              projects: 1,
              total_award_amount: 50_000,
            },
          ],
        },
      ]);
    },
  );

  it('orders fiscal years by year, whatever they hold', () => {
    const rows = [
      award({ appl_id: 1, award_amount: 900_000, fiscal_year: 2024 }),
      award({ appl_id: 2, award_amount: null, fiscal_year: 2022 }),
      award({ appl_id: 3, award_amount: 100_000, fiscal_year: 2023 }),
      award({ appl_id: 4, award_amount: 500_000, fiscal_year: 1998 }),
    ];
    expect(groupsBy('fiscal_year', rows)).toMatchObject([
      { key: '1998', label: null, total_award_amount: 500_000 },
      { key: '2022', label: null, total_award_amount: null },
      { key: '2023', label: null, total_award_amount: 100_000 },
      { key: '2024', label: null, total_award_amount: 900_000 },
    ]);
  });

  it('gives one breakdown per dimension asked for, in that order', () => {
    const { breakdowns } = aggregateAwards([award()], ['org_state', 'fiscal_year', 'funding_ic']);
    expect(
      breakdowns.map(({ dimension, counts_overlap }) => ({ dimension, counts_overlap })),
    ).toEqual([
      { dimension: 'org_state', counts_overlap: false },
      { dimension: 'fiscal_year', counts_overlap: false },
      { dimension: 'funding_ic', counts_overlap: true },
    ]);
    expect(aggregateAwards([award()], []).breakdowns).toEqual([]);
  });

  it.each(DIMENSIONS)('has no groups by %s in an empty set', (dimension) => {
    expect(groupsBy(dimension, [])).toEqual([]);
  });

  it('counts a project once in each group it appears in', () => {
    const rows = [
      award({ appl_id: 1, fiscal_year: 2023 }),
      award({ appl_id: 2, fiscal_year: 2023 }),
      award({ appl_id: 3, fiscal_year: 2024 }),
    ];
    expect(groupsBy('fiscal_year', rows)).toMatchObject([
      { award_years: 2, key: '2023', projects: 1 },
      { award_years: 1, key: '2024', projects: 1 },
    ]);
  });
});

describe('labels', () => {
  it.each<{ dimension: Dimension; fields: Partial<UpstreamProject>; key: string }>([
    { dimension: 'activity_code', fields: { activity_code: 'ZZ9' }, key: 'ZZ9' },
    // In the table, which has no title for it.
    { dimension: 'activity_code', fields: { activity_code: 'N01' }, key: 'N01' },
    {
      dimension: 'administering_ic',
      fields: { agency_ic_admin: { abbreviation: 'QQX' } },
      key: 'QQX',
    },
    { dimension: 'award_type', fields: { award_type: 'X' }, key: 'X' },
    { dimension: 'funding_ic', fields: { agency_ic_fundings: [paidBy('QQX', 1)] }, key: 'QQX' },
    { dimension: 'funding_mechanism', fields: { funding_mechanism: 'Prizes' }, key: 'Prizes' },
    { dimension: 'org_state', fields: { organization: { org_state: 'ZZ' } }, key: 'ZZ' },
    {
      dimension: 'organization_type',
      fields: { organization_type: { code: '40', name: 'SCHOOLS OF MEDICINE' } },
      key: '40',
    },
  ])('are null for the $dimension $key, which has no known name', ({ dimension, fields, key }) => {
    expect(labelsBy(dimension, [award({ award_amount: 1, ...fields })])).toEqual({ [key]: null });
  });

  const organization = (org_name: string | null) => ({
    organization: { org_ipf_code: '9900077', org_name },
  });

  it("give an organization its latest year's name, wherever that row stands", () => {
    const rows = [
      award({ appl_id: 1, fiscal_year: 2022, ...organization('WESTERMOOR COLLEGE') }),
      award({ appl_id: 2, fiscal_year: 2024, ...organization('WESTERMOOR UNIVERSITY') }),
      // The highest appl_id, and not the latest year.
      award({ appl_id: 3, fiscal_year: 2020, ...organization('WESTERMOOR NIGHT SCHOOL') }),
    ];
    expect(groupsBy('organization', rows)).toMatchObject([
      { award_years: 3, key: '9900077', label: 'WESTERMOOR UNIVERSITY' },
    ]);
    expect(labelsBy('organization', rows.toReversed())).toEqual({
      '9900077': 'WESTERMOOR UNIVERSITY',
    });
  });

  it('settle on one name in either order when two rows of the latest year disagree', () => {
    const rows = [
      award({ appl_id: 1, fiscal_year: 2024, ...organization('WESTERMOOR COLLEGE') }),
      award({ appl_id: 2, fiscal_year: 2024, ...organization('WESTERMOOR UNIVERSITY') }),
    ];
    const labels = labelsBy('organization', rows);
    expect(['WESTERMOOR COLLEGE', 'WESTERMOOR UNIVERSITY']).toContain(labels['9900077']);
    expect(labelsBy('organization', rows.toReversed())).toEqual(labels);
  });

  it('fall back on the last known name when the latest row has none', () => {
    const rows = [
      award({ appl_id: 1, fiscal_year: 2021, ...organization('WESTERMOOR COLLEGE') }),
      award({ appl_id: 2, fiscal_year: 2022, ...organization('WESTERMOOR UNIVERSITY') }),
      award({ appl_id: 3, fiscal_year: 2024, ...organization(null) }),
    ];
    expect(labelsBy('organization', rows)).toEqual({ '9900077': 'WESTERMOOR UNIVERSITY' });
  });

  it('group an organization without a code by its name', () => {
    const lab = (appl_id: number, org_name: string) =>
      award({ appl_id, award_amount: 100, organization: { org_ipf_code: null, org_name } });
    const rows = [
      lab(1, 'DIVISION OF INVENTED SCIENCES'),
      lab(2, 'DIVISION OF INVENTED  SCIENCES'),
      lab(3, 'DIVISION OF IMAGINED SCIENCES'),
    ];
    expect(groupsBy('organization', rows)).toMatchObject([
      {
        award_years: 2,
        key: 'DIVISION OF INVENTED SCIENCES',
        label: 'DIVISION OF INVENTED SCIENCES',
      },
      {
        award_years: 1,
        key: 'DIVISION OF IMAGINED SCIENCES',
        label: 'DIVISION OF IMAGINED SCIENCES',
      },
    ]);
  });

  const typed = (code: string | null, name: string | null) => ({
    organization_type: { code, name },
  });

  it('name an organization type by its code, not by any school it covers', () => {
    const rows = [
      award({ appl_id: 1, fiscal_year: 2022, ...typed('10', 'SCHOOLS OF MEDICINE') }),
      award({ appl_id: 2, fiscal_year: 2023, ...typed('10', 'UNIVERSITY-WIDE') }),
      award({ appl_id: 3, fiscal_year: 2024, ...typed('10', null) }),
      // The same name under another code belongs to that code.
      award({ appl_id: 4, fiscal_year: 2024, ...typed('20', 'SCHOOLS OF MEDICINE') }),
      award({ appl_id: 5, fiscal_year: 2024, ...typed('30', 'Unavailable') }),
      award({ appl_id: 6, fiscal_year: 2024, ...typed('NP', 'N/A') }),
      award({ appl_id: 7, fiscal_year: 2024, ...typed('FP', 'Domestic For-Profits') }),
    ];
    expect(labelsBy('organization_type', rows)).toEqual({
      '10': 'Higher education',
      '20': 'Research institutes',
      '30': 'Independent hospitals',
      NP: 'Other nonprofits',
      FP: 'For-profits',
    });
    expect(groupsBy('organization_type', rows)).toMatchObject([
      { award_years: 3, key: '10' },
      { award_years: 1, key: '20' },
      { award_years: 1, key: '30' },
      { award_years: 1, key: 'FP' },
      { award_years: 1, key: 'NP' },
    ]);
  });

  it('put every row without a type code in one group with no name, whatever name it carries', () => {
    const rows = [
      award({ appl_id: 1, award_amount: 100, ...typed(null, 'Independent Hospitals') }),
      award({ appl_id: 2, award_amount: 20, ...typed(null, 'Unavailable') }),
      award({ appl_id: 3, award_amount: 3, ...typed(null, null) }),
      award({ appl_id: 4, award_amount: 4_000, organization_type: null }),
      award({ appl_id: 5, award_amount: 50_000, ...typed('30', 'Independent Hospitals') }),
    ];
    expect(groupsBy('organization_type', rows)).toMatchObject([
      { award_years: 1, key: '30', total_award_amount: 50_000 },
      { award_years: 4, key: null, label: null, total_award_amount: 4_123 },
    ]);
  });

  const reviewedBy = (srg_code: string | null, name: string | null) => ({
    full_study_section: { name, srg_code },
  });

  it("give a study section its latest year's name", () => {
    const rows = [
      award({ appl_id: 2, fiscal_year: 2019, ...reviewedBy('TIDE', 'Tides and Currents[TIDE]') }),
      award({ appl_id: 1, fiscal_year: 2023, ...reviewedBy('TIDE', 'Tidal Studies[TIDE]') }),
    ];
    expect(labelsBy('study_section', rows)).toEqual({ TIDE: 'Tidal Studies[TIDE]' });
  });

  it('call a code that starts with Z a Special Emphasis Panel, not by any one panel it covered', () => {
    const rows = [
      award({ appl_id: 1, ...reviewedBy('ZRG1', 'Invented Topics in Tides[ZRG1-TT-A(02)M]') }),
      award({ appl_id: 2, ...reviewedBy('ZCA1', null) }),
      award({ appl_id: 3, ...reviewedBy('AZTD', 'Azure Tides[AZTD]') }),
    ];
    expect(labelsBy('study_section', rows)).toEqual({
      AZTD: 'Azure Tides[AZTD]',
      ZCA1: 'Special Emphasis Panel',
      ZRG1: 'Special Emphasis Panel',
    });
  });

  it('are never borrowed by the null group from one of its rows', () => {
    const rows = [
      award({ appl_id: 1, ...reviewedBy(null, 'Tidal Studies') }),
      award({ appl_id: 2, ...reviewedBy(null, 'Azure Tides') }),
    ];
    expect(labelsBy('study_section', rows)).toEqual({ null: null });
  });
});

describe('order', () => {
  /** One row per amount under an activity code. */
  const under = (activity_code: string | null, firstId: number, ...amounts: (number | null)[]) =>
    amounts.map((award_amount, index) =>
      award({ activity_code, appl_id: firstId + index, award_amount }),
    );

  it('puts the largest total first, $0 after it, and unknown totals last', () => {
    const rows = [
      ...under('P30', 10, null, null, null),
      ...under('K99', 20, 0),
      ...under('R01', 30, 100_000),
      ...under('R21', 40, 90_000, 90_000),
    ];
    expect(amountsBy('activity_code', rows)).toEqual([
      ['R21', 180_000],
      ['R01', 100_000],
      ['K99', 0],
      ['P30', null],
    ]);
  });

  it('gives the null group no special place', () => {
    const rows = [...under('R01', 10, 100_000), ...under(null, 20, 200_000)];
    expect(keysBy('activity_code', rows)).toEqual([null, 'R01']);
  });

  it('breaks a tie on amount by award-years, most first', () => {
    const rows = [...under('K99', 10, 100_000), ...under('R01', 20, 50_000, 50_000)];
    expect(keysBy('activity_code', rows)).toEqual(['R01', 'K99']);
    const unknown = [...under('K99', 10, null), ...under('R01', 20, null, null)];
    expect(keysBy('activity_code', unknown)).toEqual(['R01', 'K99']);
  });

  it('breaks a tie on both by key', () => {
    const rows = ['R21', 'K99', 'P30'].flatMap((code, index) => under(code, index + 1, 100_000));
    expect(keysBy('activity_code', rows)).toEqual(['K99', 'P30', 'R21']);
    const unknown = ['R21', 'K99', 'P30'].flatMap((code, index) => under(code, index + 1, null));
    expect(keysBy('activity_code', unknown)).toEqual(['K99', 'P30', 'R21']);
  });
});

describe('funding_ic', () => {
  const funded = (
    appl_id: number,
    award_amount: number | null,
    agency_ic_fundings: UpstreamProject['agency_ic_fundings'],
  ) => award({ agency_ic_fundings, appl_id, award_amount });

  it('gives each of two funders its own part, where administering_ic gives one the whole', () => {
    const rows = [funded(1, 450_000, [paidBy('NCI', 300_000), paidBy('NIA', 150_000)])];
    expect(aggregateAwards(rows, ['funding_ic', 'administering_ic']).breakdowns).toEqual([
      {
        counts_overlap: true,
        dimension: 'funding_ic',
        groups: [
          {
            award_amount_spread: { min: 300_000, p25: 300_000, p75: 300_000, max: 300_000 },
            award_years: 1,
            award_years_without_amount: 0,
            key: 'NCI',
            label: 'National Cancer Institute',
            median_award_amount: 300_000,
            multiyear_award_amount: null,
            multiyear_award_years: 0,
            projects: 1,
            total_award_amount: 300_000,
          },
          {
            award_amount_spread: { min: 150_000, p25: 150_000, p75: 150_000, max: 150_000 },
            award_years: 1,
            award_years_without_amount: 0,
            key: 'NIA',
            label: 'National Institute on Aging',
            median_award_amount: 150_000,
            multiyear_award_amount: null,
            multiyear_award_years: 0,
            projects: 1,
            total_award_amount: 150_000,
          },
        ],
      },
      {
        counts_overlap: false,
        dimension: 'administering_ic',
        groups: [
          {
            award_amount_spread: { min: 450_000, p25: 450_000, p75: 450_000, max: 450_000 },
            award_years: 1,
            award_years_without_amount: 0,
            key: 'NCI',
            label: 'National Cancer Institute',
            median_award_amount: 450_000,
            multiyear_award_amount: null,
            multiyear_award_years: 0,
            projects: 1,
            total_award_amount: 450_000,
          },
        ],
      },
    ]);
  });

  it('counts an award once under a funder listed twice on it', () => {
    const rows = [
      funded(1, 400_000, [paidBy('NCI', 100_000), paidBy('NIA', 50_000), paidBy('NCI', 250_000)]),
    ];
    expect(groupsBy('funding_ic', rows)).toMatchObject([
      { award_years: 1, key: 'NCI', median_award_amount: 350_000, total_award_amount: 350_000 },
      { award_years: 1, key: 'NIA', median_award_amount: 50_000, total_award_amount: 50_000 },
    ]);
  });

  it('puts what the source attributes to nobody under a null key', () => {
    const rows = [
      funded(1, 500_000, [paidBy('NCI', 300_000)]),
      funded(2, 100_000, [paidBy('NCI', 100_000)]),
    ];
    expect(groupsBy('funding_ic', rows)).toMatchObject([
      { award_years: 2, key: 'NCI', total_award_amount: 400_000 },
      { award_years: 1, key: null, label: null, total_award_amount: 200_000 },
    ]);
  });

  it('puts a whole award without funder detail under the null key', () => {
    const rows = [funded(1, 70_000, null), funded(2, 30_000, []), funded(3, null, null)];
    expect(groupsBy('funding_ic', rows)).toEqual([
      {
        award_amount_spread: { min: 30_000, p25: 40_000, p75: 60_000, max: 70_000 },
        award_years: 3,
        award_years_without_amount: 1,
        key: null,
        label: null,
        median_award_amount: 50_000,
        multiyear_award_amount: null,
        multiyear_award_years: 0,
        projects: 1,
        total_award_amount: 100_000,
      },
    ]);
  });

  it('adds nothing for funders of an award whose own amount is missing', () => {
    // The total can't include this money, so a group that did would no longer add up to it.
    const rows = [
      funded(1, null, [paidBy('NCI', 300_000), paidBy('NIA', 1)]),
      funded(2, 10_000, [paidBy('NCI', 10_000)]),
    ];
    expect(aggregateAwards(rows, []).totals.total_award_amount).toBe(10_000);
    expect(groupsBy('funding_ic', rows)).toMatchObject([
      { award_years: 2, award_years_without_amount: 1, key: 'NCI', total_award_amount: 10_000 },
      { award_years: 1, award_years_without_amount: 1, key: 'NIA', total_award_amount: null },
    ]);
  });

  it('names a funder whose part is unpublished and leaves that part unattributed', () => {
    const rows = [funded(1, 100_000, [paidBy('NCI', 60_000), paidBy('NIA', null)])];
    expect(groupsBy('funding_ic', rows)).toMatchObject([
      { award_years_without_amount: 0, key: 'NCI', total_award_amount: 60_000 },
      { award_years_without_amount: 0, key: null, total_award_amount: 40_000 },
      { award_years_without_amount: 1, key: 'NIA', total_award_amount: null },
    ]);
  });

  it('counts a $0 award and a $0 part as published', () => {
    const rows = [
      funded(1, 0, null),
      funded(2, 0, []),
      funded(3, 5, [paidBy('NCI', 5), paidBy('NIA', 0)]),
    ];
    expect(groupsBy('funding_ic', rows)).toMatchObject([
      { award_years: 1, award_years_without_amount: 0, key: 'NCI', total_award_amount: 5 },
      { award_years: 2, award_years_without_amount: 0, key: null, total_award_amount: 0 },
      { award_years: 1, award_years_without_amount: 0, key: 'NIA', total_award_amount: 0 },
    ]);
  });
});

describe('multi-year awards in a group', () => {
  /** Each group as its key, how many multi-year awards it has, and what they are worth. */
  const multiyearBy = (dimension: Dimension, rows: readonly AwardRow[]) =>
    groupsBy(dimension, rows).map((group) => [
      group.key,
      group.multiyear_award_years,
      group.multiyear_award_amount,
    ]);

  it('are counted year by year, and are unknown for a year in which none is marked', () => {
    const rows = [
      award({ appl_id: 1, fiscal_year: 2005, multiyear_award_flag: null }),
      award({ appl_id: 2, fiscal_year: 2024, multiyear_award_flag: 'N' }),
      award({ appl_id: 3, fiscal_year: 2024, multiyear_award_flag: null }),
      award({ appl_id: 4, award_amount: 2_500_000, fiscal_year: 2025, multiyear_award_flag: 'Y' }),
      award({ appl_id: 5, award_amount: 900_000, fiscal_year: 2025, multiyear_award_flag: 'Y' }),
      award({ appl_id: 6, award_amount: 700_000, fiscal_year: 2025, multiyear_award_flag: 'N' }),
      award({ appl_id: 7, award_amount: null, fiscal_year: 2026, multiyear_award_flag: 'Y' }),
    ];
    expect(multiyearBy('fiscal_year', rows)).toEqual([
      ['2005', null, null],
      ['2024', 0, null],
      ['2025', 2, 3_400_000],
      ['2026', 1, null],
    ]);
    expect(aggregateAwards(rows, []).totals).toMatchObject({
      multiyear_award_amount: 3_400_000,
      multiyear_award_years: 3,
      multiyear_unknown_award_years: 2,
    });
  });

  it('are worth what each funder paid when they are grouped by funder', () => {
    const rows = [
      award({
        agency_ic_fundings: [paidBy('NCI', 300_000), paidBy('NIA', 150_000)],
        appl_id: 1,
        award_amount: 500_000,
        multiyear_award_flag: 'Y',
      }),
      award({
        agency_ic_fundings: [paidBy('NCI', 80_000)],
        appl_id: 2,
        award_amount: 80_000,
        multiyear_award_flag: 'N',
      }),
    ];
    expect(multiyearBy('funding_ic', rows)).toEqual([
      ['NCI', 1, 300_000],
      ['NIA', 1, 150_000],
      // What the source attributes to nobody.
      [null, 1, 50_000],
    ]);
    expect(multiyearBy('administering_ic', rows)).toEqual([['NCI', 1, 500_000]]);
  });

  it('have an unknown worth under a funder of an award with no amount, or whose part is unpublished', () => {
    const rows = [
      award({
        agency_ic_fundings: [paidBy('NHLBI', 300_000)],
        appl_id: 1,
        award_amount: null,
        multiyear_award_flag: 'Y',
      }),
      award({
        agency_ic_fundings: [paidBy('NCI', 60_000), paidBy('NIA', null)],
        appl_id: 2,
        award_amount: 60_000,
        multiyear_award_flag: 'Y',
      }),
    ];
    expect(multiyearBy('funding_ic', rows)).toEqual([
      ['NCI', 1, 60_000],
      ['NHLBI', 1, null],
      ['NIA', 1, null],
    ]);
  });

  it('do not change the order of the groups', () => {
    const under = (appl_id: number, code: string, award_amount: number, flag: string | null) =>
      award({ activity_code: code, appl_id, award_amount, multiyear_award_flag: flag });
    const rows = [
      under(1, 'R15', 500_000, 'Y'),
      under(2, 'R01', 600_000, null),
      under(3, 'DP2', 400_000, 'Y'),
      under(4, 'DP2', 90_000, 'N'),
    ];
    expect(multiyearBy('activity_code', rows)).toEqual([
      ['R01', null, null],
      ['R15', 1, 500_000],
      ['DP2', 1, 400_000],
    ]);
  });
});

describe('group amounts', () => {
  /** Gaps in different places on different rows, so that every dimension has a null group with money in it. */
  const rows = [
    award({
      agency_ic_fundings: [paidBy('NCI', 700_000), paidBy('NIA', 200_000)],
      appl_id: 1,
      award_amount: 1_000_000,
    }),
    award({
      activity_code: null,
      agency_ic_admin: null,
      appl_id: 2,
      award_amount: 200_000,
      award_type: null,
      fiscal_year: 2023,
      full_study_section: null,
      funding_mechanism: null,
      opportunity_number: null,
      organization: null,
      organization_type: null,
    }),
    award({
      activity_code: 'K99',
      agency_ic_admin: { abbreviation: 'NIA' },
      agency_ic_fundings: [paidBy('NIA', 30_000)],
      appl_id: 3,
      award_amount: 30_000,
      award_type: '1',
      fiscal_year: 2021,
      full_study_section: { srg_code: 'TIDE' },
      funding_mechanism: 'Training, Individual',
      opportunity_number: 'PAR-00-077',
      organization: {
        dept_type: 'ZOOLOGY',
        org_country: 'NEW ZEALAND',
        org_ipf_code: '9900077',
        org_state: null,
      },
    }),
    award({ appl_id: 4, award_amount: 4_567 }),
    award({ agency_ic_fundings: [paidBy('NCI', 9)], appl_id: 5, award_amount: null }),
  ];

  it.each(DIMENSIONS)('add up to the total by %s', (dimension) => {
    const amounts = groupsBy(dimension, rows).map((group) => group.total_award_amount);
    expect(aggregateAwards(rows, []).totals.total_award_amount).toBe(1_234_567);
    expect(amounts.length).toBeGreaterThan(1);
    expect(amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0)).toBe(1_234_567);
  });
});
