/**
 * @fileoverview Award-years of invented grants, contracts, and people, for tests that follow one of them
 * across its years. What a test is about is written where the row is built; the rest is filler.
 * @module tests/fixtures/lookup-rows
 */

import {
  projectRow,
  type SourceOrganization,
  type SourcePerson,
  type SourceProject,
} from './source-rows.js';

/** One person on an award, its contact unless told otherwise. */
export function person(
  first: string | null,
  last: string | null,
  profileId: number | null,
  { isContact = true, middle = '' }: { isContact?: boolean; middle?: string } = {},
): SourcePerson {
  return {
    first_name: first,
    full_name: `${first ?? ''} ${middle} ${last ?? ''}`,
    is_contact_pi: isContact,
    last_name: last,
    middle_name: middle,
    profile_id: profileId,
    title: '',
  };
}

/** An organization that holds awards. */
export function organization(name: string, ipfCode: string | null): SourceOrganization {
  return {
    city: null,
    country: null,
    dept_type: null,
    org_city: 'LAKEHOLLOW',
    org_country: 'UNITED STATES',
    org_ipf_code: ipfCode,
    org_name: name,
    org_state: 'MN',
    org_state_name: null,
    org_zipcode: '550000001',
    primary_uei: null,
  };
}

/** One year of a grant: a noncompeting continuation that isn't active, numbered by its fiscal year. */
export function grantYear(
  applId: number,
  core: string,
  fiscalYear: number,
  overrides: Partial<SourceProject> = {},
): SourceProject {
  return projectRow({
    activity_code: core.slice(0, 3),
    agency_ic_fundings: null,
    appl_id: applId,
    core_project_num: core,
    fiscal_year: fiscalYear,
    is_active: false,
    project_num: `5${core}-${String(fiscalYear).slice(2)}`,
    project_title: `${core} in ${fiscalYear}`,
    ...overrides,
  });
}

/** One year of a contract, whose "core" number is the start of its whole one and shared with others. */
export function contractYear(
  applId: number,
  projectNum: string,
  fiscalYear: number,
  overrides: Partial<SourceProject> = {},
): SourceProject {
  return projectRow({
    activity_code: 'N01',
    agency_ic_fundings: null,
    appl_id: applId,
    award_type: null,
    core_project_num: projectNum.slice(0, 11),
    fiscal_year: fiscalYear,
    is_active: false,
    project_num: projectNum,
    project_title: `Contract work in ${fiscalYear}`,
    ...overrides,
  });
}
