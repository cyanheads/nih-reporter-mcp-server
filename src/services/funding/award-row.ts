/**
 * @fileoverview The columns of every staged table, and the mapping from one NIH row to the award-year they
 * describe. Row types and output schemas derive from the column lists, so the three can't drift apart.
 * @module services/funding/award-row
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { ColumnType } from '@cyanheads/mcp-ts-core/canvas';
import type { UpstreamProject } from '@/services/reporter/types.js';

/** One column of a staged table. */
export interface Column {
  description: string;
  name: string;
  nullable: boolean;
  type: Extract<ColumnType, 'BOOLEAN' | 'DATE' | 'DOUBLE' | 'INTEGER' | 'VARCHAR'>;
}

type CellOf<C extends Column> =
  | (C['type'] extends 'BOOLEAN'
      ? boolean
      : C['type'] extends 'DOUBLE' | 'INTEGER'
        ? number
        : string)
  | (C['nullable'] extends true ? null : never);

/** A row with one value per column. DATE values are `YYYY-MM-DD` strings. */
export type RowOf<Columns extends readonly Column[]> = {
  [C in Columns[number] as C['name']]: CellOf<C>;
};

/** `award_years`: one row per award-year. */
export const AWARD_YEAR_COLUMNS = [
  {
    name: 'appl_id',
    type: 'INTEGER',
    nullable: false,
    description: 'NIH application id, unique to this award-year.',
  },
  {
    name: 'project_key',
    type: 'VARCHAR',
    nullable: false,
    description:
      'What distinct projects are counted by: the core project number for a grant, the full award number for a contract or other award.',
  },
  {
    name: 'core_project_num',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Core project number, the same in every year of a grant but shared by unrelated contracts, or null when none is recorded.',
  },
  {
    name: 'project_num',
    type: 'VARCHAR',
    nullable: true,
    description: 'Full award number, such as 5R01CA240638-03, or null when none is recorded.',
  },
  {
    name: 'subproject_id',
    type: 'VARCHAR',
    nullable: true,
    description:
      "Id of a subproject within a multi-project center, whose parent award's amount already covers it, or null when the row is not a subproject.",
  },
  {
    name: 'title',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Title of the project on this award-year, which can change from year to year, or null when none is recorded.',
  },
  {
    name: 'fiscal_year',
    type: 'INTEGER',
    nullable: false,
    description: 'Federal fiscal year of the award, which runs from October to September.',
  },
  {
    name: 'agency_code',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Agency as RePORTER writes it on rows, such as NIH or VA, with SAMHSA spelled SAMSHA, or null when none is recorded.',
  },
  {
    name: 'administering_ic',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Abbreviation of the institute or center that administers the award, such as NCI, or null when none is recorded.',
  },
  {
    name: 'administering_ic_code',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Two-letter code of the administering institute or center, such as CA for NCI, or null when none is recorded.',
  },
  {
    name: 'activity_code',
    type: 'VARCHAR',
    nullable: true,
    description: 'Activity code, such as R01, or null when none is recorded.',
  },
  {
    name: 'award_type',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Application type, such as 1 for new, 3 for a supplement, or 5 for a noncompeting continuation, or null when none is recorded. Intramural projects carry 1 in every year.',
  },
  {
    name: 'funding_mechanism',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Funding mechanism as RePORTER words it, such as Research Centers, or null when none is recorded.',
  },
  {
    name: 'opportunity_number',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Number of the funding opportunity the application answered, such as PAR-18-560, or null when none is recorded.',
  },
  {
    name: 'study_section',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Code of the study section that reviewed the application, or null when none is recorded.',
  },
  {
    name: 'study_section_name',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Name of that study section on this row, which can differ between rows with the same code, or null when none is recorded.',
  },
  {
    name: 'org_name',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Organization that holds the award, under the name RePORTER files it by, or null when none is recorded.',
  },
  {
    name: 'org_ipf_code',
    type: 'VARCHAR',
    nullable: true,
    description:
      "NIH's id for the organization, which stays the same when the name is written differently, or null when it has none, as with NIH's own laboratories.",
  },
  {
    name: 'org_department',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Department type at the organization, such as BIOCHEMISTRY, or null when none is recorded.',
  },
  {
    name: 'org_city',
    type: 'VARCHAR',
    nullable: true,
    description: 'City of the organization, or null when none is recorded.',
  },
  {
    name: 'org_state',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Two-letter US state or territory code of the organization, or null when none is recorded, as outside the US and for NIH laboratories.',
  },
  {
    name: 'org_country',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Country of the organization in capitals, such as UNITED STATES, or null when none is recorded.',
  },
  {
    name: 'congressional_district',
    type: 'VARCHAR',
    nullable: true,
    description:
      'US congressional district of the organization, such as OR-01, or null when none is recorded.',
  },
  {
    name: 'award_amount',
    type: 'DOUBLE',
    nullable: true,
    description:
      'Total awarded for this fiscal year in nominal US dollars, or null when NIH published no amount, which is not the same as zero.',
  },
  {
    name: 'direct_cost',
    type: 'DOUBLE',
    nullable: true,
    description:
      'Direct cost in nominal US dollars, which with indirect_cost does not add up to award_amount on every row, or null when NIH published none.',
  },
  {
    name: 'indirect_cost',
    type: 'DOUBLE',
    nullable: true,
    description: 'Indirect cost in nominal US dollars, or null when NIH published none.',
  },
  {
    name: 'is_active',
    type: 'BOOLEAN',
    nullable: true,
    description:
      "True while the award's budget period has not ended, or null when RePORTER does not say.",
  },
  {
    name: 'project_start',
    type: 'DATE',
    nullable: true,
    description: 'First day of the whole project (YYYY-MM-DD), or null when none is recorded.',
  },
  {
    name: 'project_end',
    type: 'DATE',
    nullable: true,
    description:
      'Last day of the whole project as now planned (YYYY-MM-DD), or null when none is recorded.',
  },
  {
    name: 'budget_end',
    type: 'DATE',
    nullable: true,
    description:
      'Last day of the budget period this award pays for (YYYY-MM-DD), or null when none is recorded.',
  },
] as const satisfies readonly Column[];

/** `award_year_ics`: one row per award-year and funder. */
export const AWARD_YEAR_IC_COLUMNS = [
  {
    name: 'appl_id',
    type: 'INTEGER',
    nullable: false,
    description: 'NIH application id of the award-year, as in award_years.',
  },
  {
    name: 'funding_ic',
    type: 'VARCHAR',
    nullable: true,
    description:
      'Abbreviation of an institute or center that paid for the award, or null when none is recorded.',
  },
  {
    name: 'funding_ic_code',
    type: 'VARCHAR',
    nullable: true,
    description: 'Two-letter code of that institute or center, or null when none is recorded.',
  },
  {
    name: 'amount',
    type: 'DOUBLE',
    nullable: true,
    description:
      'What it paid toward the award-year in nominal US dollars, or null when NIH published no amount.',
  },
] as const satisfies readonly Column[];

/** `cohorts`: one row per set of filters read onto the canvas. */
export const COHORT_COLUMNS = [
  {
    name: 'cohort_id',
    type: 'VARCHAR',
    nullable: false,
    description: 'Id of the cohort, the same whenever the same filters are sent.',
  },
  {
    name: 'filters',
    type: 'VARCHAR',
    nullable: false,
    description: 'The filters that define the cohort, as JSON text.',
  },
  {
    name: 'matched_rows',
    type: 'INTEGER',
    nullable: false,
    description: 'Rows RePORTER matched to the filters, uncounted subprojects included.',
  },
  {
    name: 'read_rows',
    type: 'INTEGER',
    nullable: false,
    description: 'How many of those rows have been read so far.',
  },
  {
    name: 'complete',
    type: 'BOOLEAN',
    nullable: false,
    description: 'True once every matched row has been read.',
  },
] as const satisfies readonly Column[];

/** `cohort_members`: which rows each cohort read. */
export const COHORT_MEMBER_COLUMNS = [
  {
    name: 'cohort_id',
    type: 'VARCHAR',
    nullable: false,
    description: 'Id of the cohort, as in cohorts.',
  },
  {
    name: 'appl_id',
    type: 'INTEGER',
    nullable: false,
    description: 'NIH application id of a row that cohort read.',
  },
] as const satisfies readonly Column[];

/** One award-year with the columns of `award_years`. */
export type AwardYear = RowOf<typeof AWARD_YEAR_COLUMNS>;

/** What one institute or center paid toward an award-year. */
export interface Funder {
  amount: number | null;
  ic: string | null;
  ic_code: string | null;
}

/** One award-year with its funders, which are staged in a table of their own. */
export interface AwardRow extends AwardYear {
  funders: readonly Funder[];
}

/** `include_fields` names for response fields. The source takes each name in PascalCase: `agency_ic_admin` → `AgencyIcAdmin`. */
export function includeFields(names: readonly (keyof UpstreamProject)[]): readonly string[] {
  return names.map((name) =>
    name.replace(/(?:^|_)([a-z])/g, (_match, letter: string) => letter.toUpperCase()),
  );
}

/** The `include_fields` of any read that will be totalled. The service adds the row's identity itself. */
export const AWARD_ROW_FIELDS = includeFields([
  'activity_code',
  'agency_code',
  'agency_ic_admin',
  'agency_ic_fundings',
  'award_amount',
  'award_type',
  'budget_end',
  'cong_dist',
  'core_project_num',
  'direct_cost_amt',
  'full_study_section',
  'funding_mechanism',
  'indirect_cost_amt',
  'is_active',
  'opportunity_number',
  'organization',
  'project_end_date',
  'project_num',
  'project_start_date',
  'project_title',
  'subproject_id',
]);

/** A source string on one line, with each run of whitespace as a single space. Blank and missing are null. */
export function cleanText(value: string | null | undefined): string | null {
  return value?.replace(/[\s\u{85}]+/gu, ' ').trim() || null;
}

/** First, middle, and last name with single spaces, or null when the source has none of them. */
export function personName(person: {
  first_name?: string | null | undefined;
  last_name?: string | null | undefined;
  middle_name?: string | null | undefined;
}): string | null {
  return cleanText(
    [person.first_name, person.middle_name, person.last_name].filter(Boolean).join(' '),
  );
}

/** `award_type` of a supplement, which describes the added work and not the project. */
const SUPPLEMENT = '3';

/** Orders award-years so that the one to describe a project by comes first: the latest, and within a year not a supplement. */
export function latestFirst(a: UpstreamProject, b: UpstreamProject): number {
  const isSupplement = (row: UpstreamProject) => Number(row.award_type === SUPPLEMENT);
  return (
    b.fiscal_year - a.fiscal_year || isSupplement(a) - isSupplement(b) || b.appl_id - a.appl_id
  );
}

const CalendarDateSchema = z.iso.date();

/** The date a source timestamp opens with, or null when it opens with none that a calendar has. */
export function dateOnly(value: string | null | undefined): string | null {
  const parsed = CalendarDateSchema.safeParse(value?.trimStart().slice(0, 'YYYY-MM-DD'.length));
  return parsed.success ? parsed.data : null;
}

const GRANT_CORE = /^[A-Z][A-Z0-9]{2}[A-Z]{2}\d{6}$/;

/** Maps one NIH row, read with {@link AWARD_ROW_FIELDS}. A field the request left out is null. */
export function toAwardRow(row: UpstreamProject): AwardRow {
  const coreProjectNum = cleanText(row.core_project_num);
  const projectNum = cleanText(row.project_num);
  const organization = row.organization;
  return {
    appl_id: row.appl_id,
    // Unrelated contracts share a "core" number, so only a grant's stands for one project. A row with no
    // number to go by is a project of its own.
    project_key:
      coreProjectNum !== null && GRANT_CORE.test(coreProjectNum)
        ? coreProjectNum
        : (projectNum ?? String(row.appl_id)),
    core_project_num: coreProjectNum,
    project_num: projectNum,
    subproject_id: cleanText(row.subproject_id),
    title: cleanText(row.project_title),
    fiscal_year: row.fiscal_year,
    agency_code: cleanText(row.agency_code),
    administering_ic: cleanText(row.agency_ic_admin?.abbreviation),
    administering_ic_code: cleanText(row.agency_ic_admin?.code),
    activity_code: cleanText(row.activity_code),
    award_type: cleanText(row.award_type),
    funding_mechanism: cleanText(row.funding_mechanism),
    opportunity_number: cleanText(row.opportunity_number),
    study_section: cleanText(row.full_study_section?.srg_code),
    study_section_name: cleanText(row.full_study_section?.name),
    org_name: cleanText(organization?.org_name),
    org_ipf_code: cleanText(organization?.org_ipf_code),
    org_department: cleanText(organization?.dept_type),
    org_city: cleanText(organization?.org_city),
    org_state: cleanText(organization?.org_state),
    org_country: cleanText(organization?.org_country),
    congressional_district: cleanText(row.cong_dist),
    award_amount: row.award_amount ?? null,
    direct_cost: row.direct_cost_amt ?? null,
    indirect_cost: row.indirect_cost_amt ?? null,
    is_active: row.is_active ?? null,
    project_start: dateOnly(row.project_start_date),
    project_end: dateOnly(row.project_end_date),
    budget_end: dateOnly(row.budget_end),
    funders: (row.agency_ic_fundings ?? []).map((funder) => ({
      ic: cleanText(funder.abbreviation),
      ic_code: cleanText(funder.code),
      amount: funder.total_cost ?? null,
    })),
  };
}
