/**
 * @fileoverview How one NIH row becomes an award-year, and the columns every staged table promises.
 * @module tests/services/funding/award-row.test
 */

import { describe, expect, it } from 'vitest';
import {
  AWARD_ROW_FIELDS,
  AWARD_YEAR_COLUMNS,
  AWARD_YEAR_IC_COLUMNS,
  type AwardRow,
  COHORT_COLUMNS,
  COHORT_MEMBER_COLUMNS,
  type Column,
  includeFields,
  toAwardRow,
} from '@/services/funding/award-row.js';
import { UpstreamProjectSchema } from '@/services/reporter/reporter-schemas.js';
import type { UpstreamProject } from '@/services/reporter/types.js';
import { FULL_SOURCE_ROW } from '../../fixtures/full-project.js';
import { asRequested, upstreamRow } from '../../helpers/award-rows.js';

const mapped = (overrides: Partial<UpstreamProject> = {}) => toAwardRow(upstreamRow(overrides));

const FULL_AWARD_ROW: AwardRow = {
  appl_id: 10_990_077,
  project_key: 'P30AG900077',
  core_project_num: 'P30AG900077',
  project_num: '5P30AG900077-12',
  subproject_id: '5417',
  title: 'Tidal memory in invented molluscs',
  fiscal_year: 2023,
  agency_code: 'NIH',
  administering_ic: 'NIA',
  administering_ic_code: 'AG',
  activity_code: 'P30',
  award_type: '5',
  funding_mechanism: 'Research Centers',
  opportunity_number: 'PAR-00-077',
  study_section: 'TIDE',
  study_section_name: 'Tidal Studies Study Section[TIDE]',
  org_name: 'WESTERMOOR MARINE INSTITUTE',
  org_ipf_code: '9900077',
  org_type_code: '20',
  org_type_name: 'Research Institutes',
  org_department: 'ZOOLOGY',
  org_city: 'GULLHAVEN',
  org_state: 'ME',
  org_country: 'UNITED STATES',
  congressional_district: 'ME-01',
  award_amount: 1_234_567,
  direct_cost: 800_001,
  indirect_cost: 434_566,
  is_multiyear: false,
  is_active: true,
  project_start: '2011-04-02',
  project_end: '2026-03-30',
  budget_start: '2023-04-01',
  budget_end: '2024-03-31',
  funders: [
    { ic: 'NIAAA', ic_code: 'AA', amount: 1_000_000 },
    { ic: 'NCI', ic_code: 'CA', amount: 234_567 },
  ],
};

/** A row that says nothing beyond which award-year it is. */
const EMPTY_AWARD_ROW: AwardRow = {
  appl_id: 10_990_078,
  project_key: '10990078',
  core_project_num: null,
  project_num: null,
  subproject_id: null,
  title: null,
  fiscal_year: 1990,
  agency_code: null,
  administering_ic: null,
  administering_ic_code: null,
  activity_code: null,
  award_type: null,
  funding_mechanism: null,
  opportunity_number: null,
  study_section: null,
  study_section_name: null,
  org_name: null,
  org_ipf_code: null,
  org_type_code: null,
  org_type_name: null,
  org_department: null,
  org_city: null,
  org_state: null,
  org_country: null,
  congressional_district: null,
  award_amount: null,
  direct_cost: null,
  indirect_cost: null,
  is_multiyear: null,
  is_active: null,
  project_start: null,
  project_end: null,
  budget_start: null,
  budget_end: null,
  funders: [],
};

const IDENTITY = { appl_id: 10_990_078, fiscal_year: 1990 };

describe('toAwardRow', () => {
  it('maps every column of a full row', () => {
    expect(toAwardRow(UpstreamProjectSchema.parse(FULL_SOURCE_ROW))).toEqual(FULL_AWARD_ROW);
  });

  it('asks the source for every field it reads', () => {
    const answered = asRequested(UpstreamProjectSchema.parse(FULL_SOURCE_ROW), AWARD_ROW_FIELDS);
    expect(toAwardRow(answered)).toEqual(FULL_AWARD_ROW);
  });

  it('reads a field the source left out as null', () => {
    expect(toAwardRow(IDENTITY)).toEqual(EMPTY_AWARD_ROW);
  });

  it('reads null fields and objects of nulls as null', () => {
    const nulls = Object.fromEntries(
      Object.keys(UpstreamProjectSchema.shape).map((name) => [name, null]),
    );
    const row = UpstreamProjectSchema.parse({
      ...nulls,
      ...IDENTITY,
      agency_ic_admin: { abbreviation: null, code: null, name: null },
      full_study_section: { name: null, srg_code: null },
      organization: {
        dept_type: null,
        org_city: null,
        org_country: null,
        org_ipf_code: null,
        org_name: null,
        org_state: null,
        primary_uei: null,
      },
      organization_type: { code: null, name: null },
    });
    expect(toAwardRow(row)).toEqual(EMPTY_AWARD_ROW);
  });

  it('reads blank strings as null', () => {
    const row: UpstreamProject = {
      ...IDENTITY,
      activity_code: '',
      agency_code: ' ',
      agency_ic_admin: { abbreviation: '', code: ' ', name: '' },
      award_type: '',
      budget_end: '',
      budget_start: ' ',
      cong_dist: '  ',
      core_project_num: '',
      full_study_section: { name: ' ', srg_code: '' },
      funding_mechanism: '\t',
      multiyear_award_flag: ' ',
      opportunity_number: '',
      organization: {
        dept_type: '',
        org_city: ' ',
        org_country: '',
        org_ipf_code: ' ',
        org_name: '',
        org_state: ' ',
      },
      organization_type: { code: ' ', name: '' },
      project_end_date: ' ',
      project_num: ' ',
      project_start_date: '',
      subproject_id: ' ',
    };
    expect(toAwardRow(row)).toEqual(EMPTY_AWARD_ROW);
  });

  it('keeps zero amounts and a false flag, which are answers and not gaps', () => {
    expect(
      mapped({ award_amount: 0, direct_cost_amt: 0, indirect_cost_amt: 0, is_active: false }),
    ).toMatchObject({ award_amount: 0, direct_cost: 0, indirect_cost: 0, is_active: false });
  });

  it('writes a name with runs of spaces or a break in it on one line', () => {
    expect(
      mapped({
        full_study_section: { name: 'Imaginary  Studies\r\nStudy Section', srg_code: ' IMGN ' },
        organization: { org_name: '  NORTH  LAKEHOLLOW   STATE\u2028UNIVERSITY ' },
      }),
    ).toMatchObject({
      org_name: 'NORTH LAKEHOLLOW STATE UNIVERSITY',
      study_section: 'IMGN',
      study_section_name: 'Imaginary Studies Study Section',
    });
  });

  it.each([
    { source: '2024-02-14T00:00:00', date: '2024-02-14' },
    { source: '2024-02-14T16:17:48', date: '2024-02-14' },
    // The day is cut out, never converted, so no reader's time zone can move it.
    { source: '2024-02-14T23:59:59-08:00', date: '2024-02-14' },
    { source: '2024-02-14', date: '2024-02-14' },
    { source: 'pending', date: null },
    // DuckDB refuses a day that no calendar has, and the whole table with it.
    { source: '2024-13-45T00:00:00', date: null },
    { source: '2023-02-29', date: null },
    { source: '2024-02-29', date: '2024-02-29' },
  ])('cuts the timestamp $source to $date', ({ source, date }) => {
    expect(
      mapped({
        budget_end: source,
        budget_start: source,
        project_end_date: source,
        project_start_date: source,
      }),
    ).toMatchObject({
      budget_end: date,
      budget_start: date,
      project_end: date,
      project_start: date,
    });
  });

  it.each([
    { flag: 'Y', isMultiyear: true },
    { flag: 'N', isMultiyear: false },
    { flag: null, isMultiyear: null },
    { flag: undefined, isMultiyear: null },
    { flag: '', isMultiyear: null },
    { flag: 'n/a', isMultiyear: null },
    { flag: 'Yes', isMultiyear: null },
    { flag: '1', isMultiyear: null },
  ])('reads the multi-year flag $flag as $isMultiyear', ({ flag, isMultiyear }) => {
    expect(mapped({ multiyear_award_flag: flag }).is_multiyear).toBe(isMultiyear);
  });

  it.each([
    { flag: 'N', isMultiyear: false, what: 'an award marked N' },
    { flag: null, isMultiyear: null, what: 'an award that is not marked' },
  ])('never takes $what for a multi-year one by its five-year budget period', (example) => {
    expect(
      mapped({
        budget_end: '2030-09-29T00:00:00',
        budget_start: '2025-09-30T00:00:00',
        multiyear_award_flag: example.flag,
      }),
    ).toMatchObject({
      budget_end: '2030-09-29',
      budget_start: '2025-09-30',
      is_multiyear: example.isMultiyear,
    });
  });

  it('never takes the mark off an award for a budget period of one year', () => {
    expect(
      mapped({
        budget_end: '2025-08-31T00:00:00',
        budget_start: '2024-09-01T00:00:00',
        multiyear_award_flag: 'Y',
      }).is_multiyear,
    ).toBe(true);
  });

  it.each([
    { what: 'a code and a name', code: '30', name: 'Independent Hospitals' },
    // The code is never worked out from the name.
    { what: 'a name alone', code: null, name: 'Independent Hospitals' },
    { what: 'a code alone', code: 'FP', name: null },
    // The filter finds rows by these words too, so they are kept as published.
    { what: 'a word for no name', code: null, name: 'Unavailable' },
    { what: 'a word for no name beside a code', code: '10', name: 'N/A' },
    { what: 'a code in no table', code: 'ZZ', name: 'NA' },
  ])('keeps an organization type with $what as it is', ({ code, name }) => {
    expect(mapped({ organization_type: { code, name } })).toMatchObject({
      org_type_code: code,
      org_type_name: name,
    });
  });

  it('keeps a funder that has no name or no amount', () => {
    expect(
      mapped({
        agency_ic_fundings: [
          { abbreviation: 'NCI', code: 'CA', fy: 2024, name: 'NATIONAL CANCER INSTITUTE' },
          { abbreviation: null, code: null, fy: null, name: null, total_cost: 5_000 },
          { abbreviation: 'NIA', code: 'AG', total_cost: 0 },
        ],
      }).funders,
    ).toEqual([
      { ic: 'NCI', ic_code: 'CA', amount: null },
      { ic: null, ic_code: null, amount: 5_000 },
      { ic: 'NIA', ic_code: 'AG', amount: 0 },
    ]);
  });
});

describe('project_key', () => {
  it.each([
    { what: 'an R01', core: 'R01CA900001', num: '5R01CA900001-03', key: 'R01CA900001' },
    { what: 'its supplement', core: 'R01CA900001', num: '3R01CA900001-03S1', key: 'R01CA900001' },
    { what: 'digits in the activity', core: 'UL1TR900004', num: null, key: 'UL1TR900004' },
    {
      what: 'an intramural project',
      core: 'ZIABC900005',
      num: '1ZIABC900005-09',
      key: 'ZIABC900005',
    },
    { what: 'a padded core number', core: ' R01CA900001 ', num: null, key: 'R01CA900001' },
  ])('is the core number for $what', ({ core, num, key }) => {
    expect(mapped({ core_project_num: core, project_num: num }).project_key).toBe(key);
  });

  it.each([
    { what: 'a contract', core: 'HHSN9990', num: '75N99900D00001-0-1' },
    { what: 'five serial digits', core: 'R01CA90001', num: '5R01CA90001-03' },
    { what: 'seven serial digits', core: 'R01CA9000012', num: '5R01CA9000012-03' },
    { what: 'no core number', core: null, num: '75N99900D00001-0-1' },
  ])('is the full award number for $what', ({ core, num }) => {
    expect(mapped({ core_project_num: core, project_num: num }).project_key).toBe(num);
  });

  it.each([
    { what: 'neither number', core: null },
    { what: 'only a contract core number, which unrelated contracts share', core: 'HHSN9990' },
  ])('is the application id for a row with $what', ({ core }) => {
    const row = mapped({ appl_id: 10_000_042, core_project_num: core, project_num: null });
    expect(row.project_key).toBe('10000042');
  });
});

describe('include_fields', () => {
  it("writes each response field in the source's PascalCase", () => {
    expect(includeFields(['agency_ic_admin', 'cong_dist', 'organization'])).toEqual([
      'AgencyIcAdmin',
      'CongDist',
      'Organization',
    ]);
  });

  it('asks a read that will be totalled for titles, but for no other text and nobody by name', () => {
    expect(AWARD_ROW_FIELDS).toHaveLength(24);
    expect(AWARD_ROW_FIELDS).toEqual(
      expect.arrayContaining([
        'BudgetStart',
        'MultiyearAwardFlag',
        'OrganizationType',
        'ProjectTitle',
      ]),
    );
    for (const field of [
      'AbstractText',
      'PhrText',
      'PrefTerms',
      'PrincipalInvestigators',
      'ProgramOfficers',
      'Terms',
    ]) {
      expect(AWARD_ROW_FIELDS).not.toContain(field);
    }
  });
});

type Promised = readonly [name: string, type: Column['type'], nullable: boolean];

const describeColumns = (columns: readonly Column[]): Promised[] =>
  columns.map(({ name, type, nullable }) => [name, type, nullable]);

describe('staged columns', () => {
  it('promises these for award_years', () => {
    expect(describeColumns(AWARD_YEAR_COLUMNS)).toEqual<Promised[]>([
      ['appl_id', 'INTEGER', false],
      ['project_key', 'VARCHAR', false],
      ['core_project_num', 'VARCHAR', true],
      ['project_num', 'VARCHAR', true],
      ['subproject_id', 'VARCHAR', true],
      ['title', 'VARCHAR', true],
      ['fiscal_year', 'INTEGER', false],
      ['agency_code', 'VARCHAR', true],
      ['administering_ic', 'VARCHAR', true],
      ['administering_ic_code', 'VARCHAR', true],
      ['activity_code', 'VARCHAR', true],
      ['award_type', 'VARCHAR', true],
      ['funding_mechanism', 'VARCHAR', true],
      ['opportunity_number', 'VARCHAR', true],
      ['study_section', 'VARCHAR', true],
      ['study_section_name', 'VARCHAR', true],
      ['org_name', 'VARCHAR', true],
      ['org_ipf_code', 'VARCHAR', true],
      ['org_type_code', 'VARCHAR', true],
      ['org_type_name', 'VARCHAR', true],
      ['org_department', 'VARCHAR', true],
      ['org_city', 'VARCHAR', true],
      ['org_state', 'VARCHAR', true],
      ['org_country', 'VARCHAR', true],
      ['congressional_district', 'VARCHAR', true],
      ['award_amount', 'DOUBLE', true],
      ['direct_cost', 'DOUBLE', true],
      ['indirect_cost', 'DOUBLE', true],
      ['is_multiyear', 'BOOLEAN', true],
      ['is_active', 'BOOLEAN', true],
      ['project_start', 'DATE', true],
      ['project_end', 'DATE', true],
      ['budget_start', 'DATE', true],
      ['budget_end', 'DATE', true],
    ]);
  });

  it('promises these for award_year_ics', () => {
    expect(describeColumns(AWARD_YEAR_IC_COLUMNS)).toEqual<Promised[]>([
      // Never null: every row of this table belongs to an award-year.
      ['appl_id', 'INTEGER', false],
      ['funding_ic', 'VARCHAR', true],
      ['funding_ic_code', 'VARCHAR', true],
      ['amount', 'DOUBLE', true],
    ]);
  });

  it('promises these for cohorts and cohort_members, with nothing null', () => {
    expect(describeColumns(COHORT_COLUMNS)).toEqual<Promised[]>([
      ['cohort_id', 'VARCHAR', false],
      ['filters', 'VARCHAR', false],
      ['matched_rows', 'INTEGER', false],
      ['read_rows', 'INTEGER', false],
      ['complete', 'BOOLEAN', false],
    ]);
    expect(describeColumns(COHORT_MEMBER_COLUMNS)).toEqual<Promised[]>([
      ['cohort_id', 'VARCHAR', false],
      ['appl_id', 'INTEGER', false],
    ]);
  });

  it('holds one value per column in a mapped row, and its funders beside them', () => {
    expect(Object.keys(mapped()).sort()).toEqual(
      [...AWARD_YEAR_COLUMNS.map((column) => column.name), 'funders'].sort(),
    );
  });

  it('carries no name, abstract, or term into a row that can be staged', () => {
    const staged = JSON.stringify(toAwardRow(UpstreamProjectSchema.parse(FULL_SOURCE_ROW)));
    for (const narrative of ['Quarrowby', 'Vantorrel', 'summary', 'Molluscs']) {
      expect(staged).not.toContain(narrative);
    }
  });
});
