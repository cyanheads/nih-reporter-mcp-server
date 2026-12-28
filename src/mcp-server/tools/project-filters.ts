/**
 * @fileoverview The filters that searching and totalling awards share: their inputs, the checks that need no
 * request, the criteria they become, and which of their values nothing matched.
 * @module mcp-server/tools/project-filters
 */

import { z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import type { AwardRow } from '@/services/funding/award-row.js';
import type { ProjectCriteria } from '@/services/reporter/types.js';
import type { appliedFiltersSchema, unmatchedValuesSchema } from './input-notes.js';
import { MAX_PROFILE_ID } from './investigator-name.js';
import { hasFilterText, opportunityMatches } from './opportunity-numbers.js';
import {
  blankAsUnset,
  identifierHyphens,
  listWithDefault,
  optionalList,
  optionalText,
} from './optional-input.js';
import { exactSpellings, expandOrgNames, nameFinder } from './organization-names.js';
import {
  contractBaseOf,
  type FilterProjectId,
  parseProjectId,
  zeroFilledContractCore,
} from './project-id.js';
import { toSearchText } from './search-text.js';

/** The largest amount the source accepts. */
const MAX_AWARD_AMOUNT = 2_147_483_647;

const TEXT_FIELDS = {
  title: 'projecttitle',
  abstract: 'abstracttext',
  terms: 'terms',
} as const;

const DATE_CRITERIA = {
  project_start: 'project_start_date',
  project_end: 'project_end_date',
  award_notice: 'award_notice_date',
  date_added: 'date_added',
} as const satisfies Record<string, keyof ProjectCriteria>;

/** Checks the calendar too, but advertises only the layout: the full pattern spells out every leap year. */
const calendarDate = z.iso.date().meta({ pattern: String.raw`^\d{4}-\d{2}-\d{2}$` });

const awardAmount = z.number().int().min(0).max(MAX_AWARD_AMOUNT).optional();

/** The inputs, to spread into a tool's input object. */
export const projectFilterShape = {
  text: optionalText(
    "Words to look for in titles, abstracts, and indexed terms. Double quotes make a phrase, and a word with punctuation inside it, such as COVID-19, is read as one. There are no * or ? wildcards, and - or ! before a word does not exclude it (use NOT with text_operator \"advanced\"). Singular and plural, accents, and a final 's are different words: Guillain-Barré misses about half of what Guillain-Barre finds, and Parkinson's doesn't find Parkinson.",
  ),
  text_operator: blankAsUnset(z.enum(['and', 'or', 'advanced']).default('and')).describe(
    'How words combine. "and" requires every word and "or" requires any word. Both ignore lowercase or mixed-case joining words. A notice flags ignored "not" in either mode and "or" under "and". Use "advanced" for AND, OR, NOT and parentheses, with AND between adjacent words.',
  ),
  text_fields: listWithDefault(z.enum(['title', 'abstract', 'terms']), {
    max: 3,
    defaults: ['title', 'abstract', 'terms'],
    description:
      'Where text is looked for. Each is judged by itself: the words have to meet in one of them, and NOT rules a word out of that one only.',
    itemDescription: 'One part of the award record.',
  }),
  fiscal_years: optionalList(z.number().int().min(1985), {
    max: 50,
    description:
      'Federal fiscal years. FY2024 runs from October 1, 2023 to September 30, 2024, and the data starts at FY1985.',
    itemDescription: 'Fiscal year, such as 2024.',
  }),
  active_only: z
    .boolean()
    .default(false)
    .describe(
      'Only awards active today, whatever their fiscal year. Cannot be combined with fiscal_years. For projects not yet ended in a fiscal year, use date_filters on project_end from today.',
    ),
  multiyear_only: z
    .boolean()
    .default(false)
    .describe(
      'Only awards RePORTER flags as multi-year, with one payment for the whole budget period. This uses the recorded flag, not the length of the award. False leaves all awards eligible, including those with no flag.',
    ),
  agencies: optionalList(z.string(), {
    max: 25,
    description:
      'Institutes, centers, or whole agencies, such as NCI, NIH, CDC, or VA. A full name or the code inside a grant number (CA for NCI) works too.',
    itemDescription: 'Abbreviation, full name, or grant-number code.',
  }),
  agency_role: blankAsUnset(z.enum(['administering', 'funding']).default('administering')).describe(
    'What agencies did for the award: administering matches who runs it, funding matches anyone who paid into it. funding needs agencies.',
  ),
  activity_codes: optionalList(z.string(), {
    max: 25,
    description: 'Activity codes, which name the kind of award.',
    itemDescription: 'Activity code, such as R01, K99, or P30.',
  }),
  award_types: optionalList(z.string(), {
    max: 12,
    description:
      'Application types, such as 1 for new awards, 2 for competing renewals, 3 for supplements, and 5 for noncompeting continuations. Intramural projects carry 1 in every year.',
    itemDescription: 'Type code, such as 1 or 4N.',
  }),
  funding_mechanisms: optionalList(z.string(), {
    max: 12,
    description: 'Broad budget categories, such as research centers or SBIR/STTR.',
    itemDescription: 'Mechanism code or name, such as RC or Research Centers.',
  }),
  spending_categories: optionalList(z.string(), {
    max: 25,
    description:
      'NIH spending categories (RCDC), matching awards in any of them unless match_all_categories is true. NIH assigns them to its own awards only, from FY2008, after the year has closed.',
    itemDescription: "Category id or exact name, such as 40 or Alzheimer's Disease.",
  }),
  match_all_categories: z
    .boolean()
    .default(false)
    .describe('Match only awards in every one of spending_categories, which it needs.'),
  study_sections: optionalList(z.string(), {
    max: 5,
    description:
      'Study sections that reviewed the application. Special emphasis panels share one code per institute, so ZRG1 covers all of them at the Center for Scientific Review.',
    itemDescription: 'Study section code, such as CIDH, or its name ending in the bracketed code.',
  }),
  project_nums: optionalList(z.string(), {
    max: 50,
    description:
      'Grants or base contracts by number, as RePORTER or a paper writes them, each matched across all its years even when an award number for one year is given. Full contract modification numbers and non-family contract numbers are not accepted; look those up with nihreporter_get_project.',
    itemDescription:
      'Grant number (R01CA240638, 5R01CA240638-03, or CA240638 without its activity code when only one grant has it) or base contract number (HHSN272201400008C, 75N93019C00051, or N01HC95160).',
  }),
  pi_profile_ids: optionalList(z.number().int().min(1).max(MAX_PROFILE_ID), {
    max: 50,
    description:
      'Principal investigators by profile id, which tells namesakes apart. Matches awards that name any of them. Amounts are whole awards, since RePORTER publishes no share per person.',
    itemDescription:
      'The profile_id of an investigator on a nihreporter_search_projects row, or of a nihreporter_get_pi_portfolio candidate.',
  }),
  org_names: optionalList(z.string().transform(identifierHyphens), {
    max: 25,
    description:
      'Organizations under the names RePORTER files them by, which can differ from the ones they use. One distinctive word finds the most. A full name can match other institutions too: Washington University also finds the University of Washington, unless org_match is exact. Each entry needs at least one letter or digit.',
    itemDescription: 'Organization name, or words of it.',
  }),
  org_match: blankAsUnset(z.enum(['contains', 'exact']).default('contains')).describe(
    'How org_names match, ignoring case: contains needs every word given to start a word of the name, in any order, and exact needs the whole name. Words are split at spaces only, so the second half of a hyphenated word is not found by itself.',
  ),
  org_states: optionalList(z.string(), {
    max: 60,
    description: 'US states and territories of the organization.',
    itemDescription: 'Two-letter code or full name, such as WA or Washington.',
  }),
  org_countries: optionalList(z.string(), {
    max: 25,
    description:
      'Countries and territories of the organization. Each needs a letter or digit after removing accents. Common names, ISO codes, accents and RePORTER spellings (such as TANZANIA U REP) are accepted. South Korea searches both SOUTH KOREA and KOREA REP OF. US territories go in org_states.',
    itemDescription: 'Country name or ISO code, such as United States, Tanzania, or GB.',
  }),
  organization_types: optionalList(z.string(), {
    max: 25,
    description:
      'Kinds of organization by code or name. 10 covers all of higher education, 20 research institutes, 30 independent hospitals, NP other nonprofits, and FP for-profits.',
    itemDescription: 'Type code or name, such as 10 or SCHOOLS OF MEDICINE.',
  }),
  departments: optionalList(z.string(), {
    max: 25,
    description: 'Department types. Only medical schools have them.',
    itemDescription: 'Department type, such as BIOCHEMISTRY.',
  }),
  opportunity_numbers: optionalList(z.string(), {
    max: 25,
    description:
      'Funding opportunities the applications answered. Matched as case-insensitive substrings with * wildcards, so send full numbers to avoid wider matches. Spaces within a number become hyphens. Separate whole numbers with spaces, commas, semicolons, an em dash, "and" or "or". Give each partial number its own entry using letters, digits, hyphens and * with at least one letter or digit.',
    itemDescription: 'Opportunity number, such as PA-20-185 or RFA-CA-21-001.',
  }),
  award_amount_min: awardAmount.describe(
    'Least amount in US dollars for one award-year. Leaves out awards without a published amount. Where subprojects are in the set, each is measured on its own.',
  ),
  award_amount_max: awardAmount.describe(
    'Most in US dollars for one award-year. Leaves out awards without a published amount.',
  ),
  date_filters: optionalList(
    z.strictObject({
      field: z
        .enum(['project_start', 'project_end', 'award_notice', 'date_added'])
        .describe(
          'Date to filter on. date_added is when the record entered RePORTER. Use each at most once.',
        ),
      from: blankAsUnset(calendarDate.optional()).describe(
        'First day to include, as YYYY-MM-DD. Left out, the range has no start.',
      ),
      to: blankAsUnset(calendarDate.optional()).describe(
        'Last day to include, as YYYY-MM-DD. Left out, the range has no end.',
      ),
    }),
    {
      max: 4,
      description: 'Date ranges, all of which must hold.',
      itemDescription: 'One inclusive range with a from, a to, or both.',
    },
  ),
};

const ProjectFiltersSchema = z.object(projectFilterShape);

export type ProjectFilters = z.infer<typeof ProjectFiltersSchema>;

/** The filters of a call that gives none. */
export const NO_FILTERS: Readonly<ProjectFilters> = Object.freeze(ProjectFiltersSchema.parse({}));

/** One filter in effect and its values. */
export type AppliedFilter = z.infer<typeof appliedFiltersSchema>[number];

/** Filters whose values no table lists, so that only the rows can show whether one was found. */
const UNLISTED_FILTERS = [
  'org_names',
  'opportunity_numbers',
  'project_nums',
  'pi_profile_ids',
] as const satisfies readonly (keyof ProjectFilters)[];

/** One value that no row of a complete set carries. */
export type UnmatchedValue = NonNullable<z.infer<typeof unmatchedValuesSchema>>[number];

/**
 * Reads each grant or base contract number. A grant without its activity code is a `short` id, which only a lookup can settle.
 *
 * @throws {McpError} `invalid_identifier` naming every value that isn't a grant or base contract number.
 */
export function readGrantNumbers(
  projectNums: readonly string[],
): { grant: FilterProjectId; value: string }[] {
  const grants: { grant: FilterProjectId; value: string }[] = [];
  const rejected: string[] = [];
  for (const value of projectNums) {
    const project = parseProjectId(value);
    if (project?.kind === 'grant' || project?.kind === 'short' || project?.kind === 'contract') {
      grants.push({ value, grant: project });
    } else rejected.push(value);
  }
  if (rejected.length > 0) {
    throw validationError(
      `Each entry of project_nums has to be one grant or base contract number, and these are not: ${rejected.map((value) => `"${value}"`).join(', ')}.`,
      { reason: 'invalid_identifier', rejected },
    );
  }
  return grants;
}

function conflict(message: string) {
  return validationError(message, { reason: 'conflicting_filters' });
}

function badRange(message: string) {
  return validationError(message, { reason: 'invalid_range' });
}

function checkFilterText(
  filter: 'opportunity_numbers' | 'org_names',
  values: readonly string[] | undefined,
): void {
  const rejected = (values ?? []).filter((value) => !hasFilterText(value));
  if (rejected.length === 0) return;
  const kind = filter === 'org_names' ? 'an organization name' : 'an opportunity number';
  throw validationError(
    `Each entry of ${filter} needs at least one letter or digit, so these cannot be searched as ${kind}: ${rejected.map((value) => `"${value}"`).join(', ')}.`,
    { reason: 'invalid_filter', input: filter, rejected },
  );
}

/**
 * Checks what can be judged without asking NIH. Call it before `resolveCodes`.
 *
 * @param hasOtherFilter - The tool narrows the search by an input of its own, such as an investigator's name.
 * @throws {McpError} `no_filters`, `invalid_text`, `conflicting_filters`, `invalid_range`,
 *   `invalid_identifier`, or `invalid_filter`.
 */
export function validateFilters(filters: ProjectFilters, hasOtherFilter = false): void {
  // Asked of the criteria, so that an input that adds none can never pass for a filter.
  if (!hasOtherFilter && Object.keys(toCriteria(filters)).length === 0) {
    throw validationError('No filter was given, and an empty search matches every award.', {
      reason: 'no_filters',
    });
  }

  if (filters.active_only && filters.fiscal_years?.length) {
    throw conflict(
      'active_only and fiscal_years cannot be combined: RePORTER would return the awards that meet either one.',
    );
  }
  if (filters.match_all_categories && !filters.spending_categories?.length) {
    throw conflict('match_all_categories needs spending_categories.');
  }
  if (filters.agency_role === 'funding' && !filters.agencies?.length) {
    throw conflict('agency_role "funding" needs agencies.');
  }

  const { award_amount_min: least, award_amount_max: most } = filters;
  if (least !== undefined && most !== undefined && least > most) {
    throw badRange(`award_amount_min (${least}) is above award_amount_max (${most}).`);
  }
  const seen = new Set<string>();
  for (const { field, from, to } of filters.date_filters ?? []) {
    if (seen.has(field)) throw badRange(`date_filters gives ${field} more than once.`);
    seen.add(field);
    if (!from && !to) throw badRange(`The date filter on ${field} has neither a from nor a to.`);
    // Dates in this layout sort as text.
    if (from && to && from > to) {
      throw badRange(`The date filter on ${field} starts (${from}) after it ends (${to}).`);
    }
  }

  readGrantNumbers(filters.project_nums ?? []);
  checkFilterText('org_names', filters.org_names);
  checkFilterText('opportunity_numbers', filters.opportunity_numbers);
}

/**
 * Builds the request from resolved filters. Names every criterion, because the source ignores one it doesn't
 * know and answers with the unfiltered set. The caller adds what its own inputs decide, such as
 * `exclude_subprojects`.
 *
 * @throws {McpError} `invalid_text`, unless the filters went through {@link validateFilters}.
 */
export function toCriteria(filters: ProjectFilters): ProjectCriteria {
  const {
    activity_codes,
    agencies,
    award_amount_max: most,
    award_amount_min: least,
    award_types,
    date_filters,
    departments,
    fiscal_years,
    funding_mechanisms,
    opportunity_numbers,
    org_countries,
    org_names,
    org_states,
    organization_types,
    pi_profile_ids,
    project_nums,
    spending_categories,
    study_sections,
    text,
  } = filters;
  return {
    ...(text && {
      advanced_text_search: {
        operator: filters.text_operator,
        search_field: filters.text_fields.map((field) => TEXT_FIELDS[field]).join(','),
        search_text: toSearchText(text, filters.text_operator),
      },
    }),
    ...(fiscal_years?.length && { fiscal_years }),
    ...(filters.active_only && { include_active_projects: true }),
    ...(filters.multiyear_only && { multi_year_award_flag: true }),
    ...(agencies?.length && {
      agencies,
      ...(filters.agency_role === 'funding' && { is_agency_admin: false, is_agency_funding: true }),
    }),
    ...(activity_codes?.length && { activity_codes }),
    ...(award_types?.length && { award_types }),
    ...(funding_mechanisms?.length && { funding_mechanism: funding_mechanisms }),
    ...(spending_categories?.length && {
      spending_categories: {
        match_all: filters.match_all_categories,
        values: spending_categories.map(Number),
      },
    }),
    ...(study_sections?.length && {
      full_study_sections: study_sections.map((srg_code) => ({ srg_code })),
    }),
    ...(project_nums?.length && { project_nums }),
    ...(pi_profile_ids?.length && { pi_profile_ids }),
    ...(org_names?.length &&
      (filters.org_match === 'exact'
        ? {
            org_names_exact_match: [...new Set(expandOrgNames(org_names).flatMap(exactSpellings))],
          }
        : { org_names: expandOrgNames(org_names) })),
    ...(org_states?.length && { org_states }),
    ...(org_countries?.length && { org_countries }),
    ...(organization_types?.length && { organization_type: organization_types }),
    ...(departments?.length && { dept_types: departments }),
    ...(opportunity_numbers?.length && { opportunity_numbers }),
    ...((least !== undefined || most !== undefined) && {
      award_amount_range: { min_amount: least ?? 0, max_amount: most ?? MAX_AWARD_AMOUNT },
    }),
    ...Object.fromEntries(
      (date_filters ?? []).map(({ field, from = '', to = '' }) => [
        DATE_CRITERIA[field],
        // RePORTER reads a bare date as midnight, before later notices and additions that day.
        { from_date: from, to_date: to ? `${to}T23:59:59.999` : '' },
      ]),
    ),
  };
}

/**
 * Lists the filters in effect, leaving out those not given. An input that only qualifies another, such as
 * `org_match`, is listed when the one it qualifies is there. The caller adds what its own inputs decide.
 *
 * @param filters - Resolved, so that codes read as they were sent.
 */
export function appliedFilters(filters: ProjectFilters): AppliedFilter[] {
  const { active_only, agencies, award_amount_max, award_amount_min, org_names, text } = filters;
  const inEffect: Partial<Record<keyof ProjectFilters, readonly (number | string)[] | undefined>> =
    {
      text: text ? [text] : [],
      text_operator: text ? [filters.text_operator] : [],
      text_fields: text ? filters.text_fields : [],
      fiscal_years: filters.fiscal_years,
      active_only: active_only ? ['true'] : [],
      multiyear_only: filters.multiyear_only ? ['true'] : [],
      agencies,
      agency_role: agencies?.length ? [filters.agency_role] : [],
      activity_codes: filters.activity_codes,
      award_types: filters.award_types,
      funding_mechanisms: filters.funding_mechanisms,
      spending_categories: filters.spending_categories,
      match_all_categories: filters.match_all_categories ? ['true'] : [],
      study_sections: filters.study_sections,
      project_nums: filters.project_nums,
      pi_profile_ids: filters.pi_profile_ids,
      org_names,
      org_match: org_names?.length ? [filters.org_match] : [],
      org_states: filters.org_states,
      org_countries: filters.org_countries,
      organization_types: filters.organization_types,
      departments: filters.departments,
      opportunity_numbers: filters.opportunity_numbers,
      award_amount_min: award_amount_min === undefined ? [] : [award_amount_min],
      award_amount_max: award_amount_max === undefined ? [] : [award_amount_max],
      date_filters: filters.date_filters?.map(({ field, from, to }) =>
        [field, from && `from ${from}`, to && `to ${to}`].filter(Boolean).join(' '),
      ),
    } satisfies Record<keyof ProjectFilters, unknown>;
  return Object.entries(inEffect).flatMap(([filter, values]) =>
    values?.length ? [{ filter, values: values.map(String) }] : [],
  );
}

/** Rows returned by RePORTER's substring match on `project_nums` that do not belong to any requested family. */
export interface OffFamilyProjectNums {
  count: number;
  examples: string[];
}

/**
 * Finds rows that do not belong to any requested grant or contract family when `project_nums` includes at least
 * one base contract number (e.g. `GS-10F-0050L/HHSP233201500115G` returned for `HHSP233201500115G`).
 */
export function offFamilyProjectNums(
  filters: Pick<ProjectFilters, 'project_nums'>,
  rows: readonly Pick<AwardRow, 'core_project_num' | 'project_num'>[],
): OffFamilyProjectNums | null {
  const requested = filters.project_nums ?? [];
  if (requested.length === 0) return null;
  const requestedBases = new Set<string>();
  const requestedCores = new Set<string>();
  for (const value of requested) {
    const parsed = parseProjectId(value);
    if (parsed?.kind === 'contract') requestedBases.add(parsed.base);
    else requestedCores.add(value);
  }
  if (requestedBases.size === 0) return null;

  let count = 0;
  const examples = new Set<string>();
  for (const row of rows) {
    const core = row.core_project_num;
    const inGrant =
      core !== null && (requestedCores.has(core) || requestedCores.has(core.slice(3)));
    const base = contractBaseOf(row.project_num);
    const inContract = base !== null && requestedBases.has(base);
    if (!inGrant && !inContract) {
      count++;
      if (row.project_num) examples.add(row.project_num);
    }
  }
  return count > 0 ? { count, examples: [...examples] } : null;
}

/**
 * Lists the values that no row carries, for the filters that have no table to be checked against. The source
 * drops such a value in silence.
 *
 * @param filters - Resolved, so that `project_nums` holds core grant numbers, normalized contract bases (with
 *   6-digit zero-filled companions for 5-digit `N` bases), and short numbers only where no grant was found under them.
 * @param rows - Every row of the set, or null when some are missing.
 * @param profileIds - Every investigator id those rows name, or null when it isn't known. Rows don't hold them.
 * @returns Null when there are values to check and something to check them against is missing.
 */
export function unmatchedValues(
  filters: ProjectFilters,
  rows: readonly AwardRow[] | null,
  profileIds: ReadonlySet<number> | null = null,
): UnmatchedValue[] | null {
  const given = UNLISTED_FILTERS.filter((filter) => filters[filter]?.length);
  if (given.length === 0) return [];
  if (rows === null || (filters.pi_profile_ids?.length && profileIds === null)) return null;

  const valuesOf = (read: (row: AwardRow) => string | null) =>
    [...new Set(rows.map(read))].filter((value) => value !== null);
  /** By the whole number, or by what follows its activity code. */
  const grants = new Set(
    valuesOf((row) => row.core_project_num).flatMap((core) => [core, core.slice(3)]),
  );
  const contractBases = new Set(valuesOf((row) => contractBaseOf(row.project_num)));
  const requestedProjects = new Set(filters.project_nums ?? []);
  const pairedCompanions = new Set(
    (filters.project_nums ?? []).flatMap((value) => {
      const zeroFilled = zeroFilledContractCore(value);
      return zeroFilled && requestedProjects.has(zeroFilled) ? [zeroFilled] : [];
    }),
  );
  const organizations = valuesOf((row) => row.org_name);
  const opportunities = valuesOf((row) => row.opportunity_number);
  const isHeld = {
    org_names: (value: string) => organizations.some(nameFinder(value, filters.org_match)),
    opportunity_numbers: (value: string) =>
      opportunities.some((held) => opportunityMatches(value, held)),
    project_nums: (value: string) => {
      // A 6-digit zero-filled companion paired with its 5-digit N base is checked as one unit on the base entry.
      if (pairedCompanions.has(value)) return true;
      const zeroFilled = zeroFilledContractCore(value);
      if (zeroFilled && requestedProjects.has(zeroFilled)) {
        return contractBases.has(value) || grants.has(zeroFilled);
      }
      return grants.has(value) || contractBases.has(value);
    },
    pi_profile_ids: (value: string) => profileIds?.has(Number(value)) ?? false,
  };
  return given.flatMap((filter) =>
    (filters[filter] ?? [])
      .map(String)
      .filter((value) => !isHeld[filter](value))
      .map((value) => ({ filter, value })),
  );
}
