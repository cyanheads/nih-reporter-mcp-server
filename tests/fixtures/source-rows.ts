/**
 * @fileoverview Builders for rows as NIH RePORTER sends them. Every person and institution is invented. The
 * shapes are the source's own: midnight timestamps, double-spaced full names, empty middle names, and nulls
 * where NIH holds no value.
 * @module tests/fixtures/source-rows
 */

export interface SourcePerson {
  first_name: string | null;
  full_name?: string;
  is_contact_pi?: boolean;
  last_name: string | null;
  middle_name: string | null;
  profile_id?: number | null;
  title?: string | null;
}

export interface SourceOrganization {
  /** Null on every row NIH sends. `org_city` holds the city. */
  city: null;
  /** Null on every row NIH sends. `org_country` holds the country. */
  country: null;
  dept_type: string | null;
  org_city: string | null;
  org_country: string | null;
  org_ipf_code: string | null;
  org_name: string | null;
  org_state: string | null;
  org_state_name: string | null;
  org_zipcode: string | null;
  primary_uei: string | null;
}

/** What kind of organization holds the award. NIH sends one even on a row that names no organization. */
export interface SourceOrganizationType {
  code: string | null;
  is_other: boolean | null;
  name: string | null;
}

export interface SourceFunding {
  abbreviation: string;
  code: string;
  direct_cost_ic: number | null;
  fy: number;
  indirect_cost_ic: number | null;
  name: string;
  total_cost: number | null;
}

/** One award-year with every field a request can ask for. */
export interface SourceProject {
  abstract_text: string | null;
  activity_code: string | null;
  agency_code: string | null;
  agency_ic_admin: { abbreviation: string; code: string; name: string } | null;
  agency_ic_fundings: SourceFunding[] | null;
  appl_id: number;
  award_amount: number | null;
  award_notice_date: string | null;
  award_type: string | null;
  budget_end: string | null;
  budget_start: string | null;
  cfda_code: string | null;
  cong_dist: string | null;
  core_project_num: string | null;
  date_added: string | null;
  direct_cost_amt: number | null;
  fiscal_year: number;
  full_study_section: { group_code: string | null; name: string; srg_code: string } | null;
  funding_mechanism: string | null;
  indirect_cost_amt: number | null;
  is_active: boolean | null;
  /** `Y` or `N`, and null on every award before FY2010 and on some later ones. */
  multiyear_award_flag: string | null;
  opportunity_number: string | null;
  organization: SourceOrganization | null;
  organization_type: SourceOrganizationType | null;
  phr_text: string | null;
  pref_terms: string | null;
  principal_investigators: SourcePerson[] | null;
  program_officers: SourcePerson[] | null;
  project_detail_url: string | null;
  project_end_date: string | null;
  project_num: string | null;
  project_start_date: string | null;
  project_title: string | null;
  spending_categories: number[] | null;
  spending_categories_desc: string | null;
  subproject_id: string | null;
}

/** One link between a grant and an article. `applid` is the grant's latest application. */
export interface SourcePublication {
  applid: number;
  coreproject: string;
  pmid: number;
}

/** The `appl_id` of the first row {@link projectRows} builds. The rest count up from it. */
export const FIRST_APPL_ID = 10_000_001;

/** One valid award-year: an R01 of the National Cancer Institute with one funder and one investigator. */
export function projectRow(overrides: Partial<SourceProject> = {}): SourceProject {
  const applId = overrides.appl_id ?? FIRST_APPL_ID;
  return {
    abstract_text:
      'We will test whether invented rows behave like real ones.\nThis is a second line.',
    activity_code: 'R01',
    agency_code: 'NIH',
    agency_ic_admin: { abbreviation: 'NCI', code: 'CA', name: 'National Cancer Institute' },
    agency_ic_fundings: [
      {
        abbreviation: 'NCI',
        code: 'CA',
        direct_cost_ic: 300_000,
        fy: 2024,
        indirect_cost_ic: 150_000,
        name: 'NATIONAL CANCER INSTITUTE',
        total_cost: 450_000,
      },
    ],
    appl_id: applId,
    award_amount: 450_000,
    award_notice_date: '2024-02-14T00:00:00',
    award_type: '5',
    budget_end: '2024-11-30T00:00:00',
    budget_start: '2023-12-01T00:00:00',
    cfda_code: '93.394',
    cong_dist: 'MN-08',
    core_project_num: 'R01CA900001',
    date_added: '2024-02-17T16:17:48',
    direct_cost_amt: 300_000,
    fiscal_year: 2024,
    full_study_section: {
      group_code: null,
      name: 'Imaginary Studies Study Section[IMGN]',
      srg_code: 'IMGN',
    },
    funding_mechanism: 'Non-SBIR/STTR',
    indirect_cost_amt: 150_000,
    is_active: true,
    multiyear_award_flag: 'N',
    opportunity_number: 'PAR-00-001',
    organization: {
      city: null,
      country: null,
      dept_type: 'BIOCHEMISTRY',
      org_city: 'LAKEHOLLOW',
      org_country: 'UNITED STATES',
      org_ipf_code: '9900001',
      org_name: 'NORTH LAKEHOLLOW STATE UNIVERSITY',
      org_state: 'MN',
      org_state_name: null,
      org_zipcode: '550000001',
      primary_uei: 'ZZTESTUEI001',
    },
    organization_type: { code: '10', is_other: false, name: 'SCHOOLS OF MEDICINE' },
    phr_text: 'Invented rows keep tests away from real people.',
    pref_terms: 'Affect;Biological Models;Testing',
    principal_investigators: [
      {
        first_name: 'Quillon',
        full_name: 'Quillon  Marrowby',
        is_contact_pi: true,
        last_name: 'Marrowby',
        middle_name: '',
        profile_id: 99_000_001,
        title: '',
      },
    ],
    program_officers: [
      {
        first_name: 'Isaura',
        full_name: 'Isaura  Fennimuir',
        last_name: 'Fennimuir',
        middle_name: '',
      },
    ],
    project_detail_url: `https://reporter.nih.gov/project-details/${applId}`,
    project_end_date: '2026-11-30T00:00:00',
    project_num: '5R01CA900001-03',
    project_start_date: '2021-12-01T00:00:00',
    project_title: 'An invented study of invented rows',
    spending_categories: [132],
    spending_categories_desc: 'Cancer',
    subproject_id: null,
    ...overrides,
  };
}

/** Rows with consecutive `appl_id`s, ascending from {@link FIRST_APPL_ID}. */
export function projectRows(
  count: number,
  overridesFor: (index: number) => Partial<SourceProject> = () => ({}),
): SourceProject[] {
  return Array.from({ length: count }, (_, index) =>
    projectRow({ appl_id: FIRST_APPL_ID + index, ...overridesFor(index) }),
  );
}

/** One valid link between a grant and an article. */
export function publicationRow(overrides: Partial<SourcePublication> = {}): SourcePublication {
  return { applid: FIRST_APPL_ID, coreproject: 'R01CA900001', pmid: 39_000_001, ...overrides };
}

/** Links with consecutive PMIDs, ascending. */
export function publicationRows(count: number): SourcePublication[] {
  return Array.from({ length: count }, (_, index) => publicationRow({ pmid: 39_000_001 + index }));
}
