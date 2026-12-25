/**
 * @fileoverview One award-year as a tool returns it: the row a search lists, the full record of a single
 * grant, and how each is read from NIH and rendered. The figures it shares with the staged tables come from
 * the same mapping and the same column descriptions.
 * @module mcp-server/tools/project-record
 */

import { z } from '@cyanheads/mcp-ts-core';
import { markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { SPENDING_CATEGORY_BY_ID } from '@/data/spending-categories.js';
import {
  type AwardRow,
  cleanText,
  dateOnly,
  includeFields,
  personName,
  toAwardRow,
} from '@/services/funding/award-row.js';
import { collapseWhitespace, decodeSourceText } from '@/services/funding/source-text.js';
import type { UpstreamProject } from '@/services/reporter/types.js';
import { awardRowSchema } from './funding-output.js';
import { blockQuote, inline, LINE_BREAK, NOT_REPORTED, usd, yesNo } from './markdown-text.js';

const award = awardRowSchema.shape;

export const projectRowSchema = z
  .object({
    appl_id: award.appl_id,
    project_num: award.project_num,
    core_project_num: award.core_project_num,
    subproject_id: award.subproject_id,
    fiscal_year: award.fiscal_year,
    title: z.string().nullable().describe('Project title, or null when none is recorded.'),
    investigators: z
      .array(
        z
          .object({
            name: z
              .string()
              .nullable()
              .describe('First, middle, and last name, or null when none is recorded.'),
            profile_id: z
              .number()
              .int()
              .nullable()
              .describe(
                "NIH's id for the person, which tells namesakes apart, or null when the row has none.",
              ),
            is_contact: z
              .boolean()
              .nullable()
              .describe(
                'True for the contact principal investigator, or null when the row does not say.',
              ),
          })
          .describe('One principal investigator.'),
      )
      .nullable()
      .describe('Principal investigators named on the award, or null when none are recorded.'),
    organization: z
      .object({
        name: award.org_name,
        department: award.org_department,
        city: award.org_city,
        state: award.org_state,
        country: award.org_country,
        ipf_code: award.org_ipf_code,
        type_code: award.org_type_code,
        type_name: award.org_type_name,
        uei: z
          .string()
          .nullable()
          .describe('Unique Entity Identifier of the organization, or null when none is recorded.'),
      })
      .nullable()
      .describe('Organization that holds the award, or null when none is recorded.'),
    agency_code: award.agency_code,
    administering_ic: z
      .object({
        code: award.administering_ic_code,
        abbreviation: award.administering_ic,
        name: z
          .string()
          .nullable()
          .describe(
            'Name of the administering institute or center, or null when none is recorded.',
          ),
      })
      .nullable()
      .describe('Institute or center that administers the award, or null when none is recorded.'),
    activity_code: award.activity_code,
    award_type: award.award_type,
    funding_mechanism: award.funding_mechanism,
    award_amount: award.award_amount,
    is_multiyear: award.is_multiyear,
    is_active: award.is_active,
    project_start: award.project_start,
    project_end: award.project_end,
    budget_start: award.budget_start,
    budget_end: award.budget_end,
    opportunity_number: award.opportunity_number,
    study_section: z
      .object({ code: award.study_section, name: award.study_section_name })
      .nullable()
      .describe('Study section that reviewed the application, or null when none is recorded.'),
    url: z
      .string()
      .nullable()
      .describe('Page of this award-year on NIH RePORTER, or null when the row has none.'),
    abstract: z
      .string()
      .nullable()
      .describe(
        "The applicant's abstract in full, or null when it was not asked for or none is recorded.",
      ),
    spending_categories: z
      .array(
        z
          .object({
            id: z.number().int().describe('Spending category id.'),
            name: z.string().nullable().describe('Category name, or null when none is known.'),
          })
          .describe('One NIH spending category.'),
      )
      .nullable()
      .describe(
        'NIH spending (RCDC) categories of the award, or null when they were not asked for or NIH has assigned none.',
      ),
    program_officers: z
      .array(
        z
          .object({
            name: z
              .string()
              .nullable()
              .describe('First, middle, and last name, or null when none is recorded.'),
          })
          .describe('One NIH program officer.'),
      )
      .nullable()
      .describe(
        'NIH staff who oversee the award, or null when they were not asked for or none are recorded.',
      ),
  })
  .describe('One award-year.');

export type ProjectRow = z.infer<typeof projectRowSchema>;

/** Name of the contact investigator, or null when none is marked. */
export function contactOf({ investigators }: Pick<ProjectRow, 'investigators'>): string | null {
  return investigators?.find((person) => person.is_contact)?.name ?? null;
}

/** The project row with everything else RePORTER publishes on a single award-year. */
export const projectRecordSchema = projectRowSchema
  .extend({
    // Always read here, unlike on a search row.
    abstract: projectRowSchema.shape.abstract.describe(
      "The applicant's abstract in full, or null when none is recorded.",
    ),
    spending_categories: projectRowSchema.shape.spending_categories.describe(
      'NIH spending (RCDC) categories of the award, or null when NIH has assigned none.',
    ),
    program_officers: projectRowSchema.shape.program_officers.describe(
      'NIH staff who oversee the award, or null when none are recorded.',
    ),
    public_health_relevance: z
      .string()
      .nullable()
      .describe(
        "The applicant's public health relevance statement in full, or null when none is recorded.",
      ),
    preferred_terms: z
      .array(z.string().describe('One term.'))
      .nullable()
      .describe(
        'Terms RePORTER derives from the title and abstract, or null when none are recorded.',
      ),
    direct_cost: award.direct_cost,
    indirect_cost: award.indirect_cost,
    funding_ics: z
      .array(
        z
          .object({
            abbreviation: z
              .string()
              .nullable()
              .describe('Abbreviation of the funder, such as NCI, or null when none is recorded.'),
            name: z
              .string()
              .nullable()
              .describe('Name of the funder, or null when none is recorded.'),
            fiscal_year: z
              .number()
              .int()
              .nullable()
              .describe('Fiscal year the money came from, or null when none is recorded.'),
            total_cost: z
              .number()
              .nullable()
              .describe(
                'What the funder paid toward award_amount in nominal US dollars, or null when NIH published no amount.',
              ),
          })
          .describe('One funder.'),
      )
      .nullable()
      .describe(
        'Institutes and centers that paid for the award, or null when RePORTER has no funder detail.',
      ),
    award_notice_date: z
      .string()
      .nullable()
      .describe('Date of the notice of award (YYYY-MM-DD), or null when none is recorded.'),
    congressional_district: award.congressional_district,
    assistance_listing: z
      .string()
      .nullable()
      .describe(
        'Federal assistance listing (CFDA) number, such as 93.394, or null when none is recorded.',
      ),
    date_added: z
      .string()
      .nullable()
      .describe('Date the row was added to RePORTER (YYYY-MM-DD), or null when none is recorded.'),
  })
  .describe('One award-year in full.');

export type ProjectRecord = z.infer<typeof projectRecordSchema>;

/** The `include_fields` of a search that returns project rows. {@link OPTIONAL_ROW_FIELDS} adds the rest. */
export const PROJECT_ROW_FIELDS = includeFields([
  'activity_code',
  'agency_code',
  'agency_ic_admin',
  'award_amount',
  'award_type',
  'budget_end',
  'budget_start',
  'core_project_num',
  'full_study_section',
  'funding_mechanism',
  'is_active',
  'multiyear_award_flag',
  'opportunity_number',
  'organization',
  'organization_type',
  'principal_investigators',
  'project_detail_url',
  'project_end_date',
  'project_num',
  'project_start_date',
  'project_title',
  'subproject_id',
]);

/** Optional parts of a project row that a search returns only when named in `include`. */
export const OPTIONAL_ROW_FIELD_NAMES = [
  'abstract',
  'spending_categories',
  'program_officers',
] as const;

export type OptionalRowField = (typeof OPTIONAL_ROW_FIELD_NAMES)[number];

/** What each part of a project row that is null unless asked for adds to {@link PROJECT_ROW_FIELDS}. */
export const OPTIONAL_ROW_FIELDS = {
  abstract: includeFields(['abstract_text']),
  spending_categories: includeFields(['spending_categories', 'spending_categories_desc']),
  program_officers: includeFields(['program_officers']),
} as const satisfies Record<OptionalRowField, readonly string[]>;

/** The `include_fields` of a full record. */
export const PROJECT_RECORD_FIELDS: readonly string[] = [
  ...PROJECT_ROW_FIELDS,
  ...Object.values(OPTIONAL_ROW_FIELDS).flat(),
  ...includeFields([
    'agency_ic_fundings',
    'award_notice_date',
    'cfda_code',
    'cong_dist',
    'date_added',
    'direct_cost_amt',
    'indirect_cost_amt',
    'phr_text',
    'pref_terms',
  ]),
];

/** Maps one NIH row. A field the request left out is null. */
export function toProjectRow(row: UpstreamProject): ProjectRow {
  const awardRow = toAwardRow(row);
  return {
    appl_id: awardRow.appl_id,
    project_num: awardRow.project_num,
    core_project_num: awardRow.core_project_num,
    subproject_id: awardRow.subproject_id,
    fiscal_year: awardRow.fiscal_year,
    title: awardRow.title,
    investigators: mapList(row.principal_investigators, (person) => ({
      name: personName(person),
      profile_id: person.profile_id ?? null,
      is_contact: person.is_contact_pi ?? null,
    })),
    organization: organizationOf(row, awardRow),
    agency_code: awardRow.agency_code,
    administering_ic: nullIfEmpty({
      code: awardRow.administering_ic_code,
      abbreviation: awardRow.administering_ic,
      name: cleanText(row.agency_ic_admin?.name),
    }),
    activity_code: awardRow.activity_code,
    award_type: awardRow.award_type,
    funding_mechanism: awardRow.funding_mechanism,
    award_amount: awardRow.award_amount,
    is_multiyear: awardRow.is_multiyear,
    is_active: awardRow.is_active,
    project_start: awardRow.project_start,
    project_end: awardRow.project_end,
    budget_start: awardRow.budget_start,
    budget_end: awardRow.budget_end,
    opportunity_number: awardRow.opportunity_number,
    study_section: nullIfEmpty({
      code: awardRow.study_section,
      name: awardRow.study_section_name,
    }),
    url: cleanText(row.project_detail_url),
    abstract: cleanProse(row.abstract_text),
    spending_categories: spendingCategories(row),
    program_officers: mapList(row.program_officers, (person) => ({ name: personName(person) })),
  };
}

/** Maps one NIH row read with {@link PROJECT_RECORD_FIELDS}. */
export function toProjectRecord(row: UpstreamProject): ProjectRecord {
  const terms =
    row.pref_terms == null
      ? undefined
      : decodeSourceText(row.pref_terms).split(';').map(collapseWhitespace);
  return {
    ...toProjectRow(row),
    public_health_relevance: cleanProse(row.phr_text),
    preferred_terms: mapList(
      terms?.filter((term) => term !== null),
      (term) => term,
    ),
    direct_cost: row.direct_cost_amt ?? null,
    indirect_cost: row.indirect_cost_amt ?? null,
    funding_ics: mapList(row.agency_ic_fundings, (funder) => ({
      abbreviation: cleanText(funder.abbreviation),
      name: cleanText(funder.name),
      fiscal_year: funder.fy ?? null,
      total_cost: funder.total_cost ?? null,
    })),
    award_notice_date: dateOnly(row.award_notice_date),
    congressional_district: cleanText(row.cong_dist),
    assistance_listing: cleanText(row.cfda_code),
    date_added: dateOnly(row.date_added),
  };
}

/** Null for an empty list as for a missing one: the source sends either where it has nothing to say. */
function mapList<From, To>(
  items: readonly From[] | null | undefined,
  map: (item: From, index: number) => To,
): To[] | null {
  return items?.length ? items.map(map) : null;
}

/** The source sends an object of nulls where it has nothing to say. */
function nullIfEmpty<T extends object>(value: T): T | null {
  return Object.values(value).some((part) => part !== null) ? value : null;
}

/** Null for a row that names no organization, although the source gives some of those a type, such as `Unavailable`. */
function organizationOf(row: UpstreamProject, awardRow: AwardRow): ProjectRow['organization'] {
  const held = nullIfEmpty({
    name: awardRow.org_name,
    department: awardRow.org_department,
    city: awardRow.org_city,
    state: awardRow.org_state,
    country: awardRow.org_country,
    ipf_code: awardRow.org_ipf_code,
    uei: cleanText(row.organization?.primary_uei),
  });
  if (held === null) return null;
  const { uei, ...organization } = held;
  return {
    ...organization,
    type_code: awardRow.org_type_code,
    type_name: awardRow.org_type_name,
    uei,
  };
}

/**
 * Text that keeps its lines and paragraphs. The source pads the lines of older abstracts to a fixed width, so
 * spaces within a line are collapsed, those around it dropped, and blank lines in a row become one.
 */
function cleanProse(value: string | null | undefined): string | null {
  if (value == null) return null;
  const lines = decodeSourceText(value)
    .split(LINE_BREAK)
    .map((line) => collapseWhitespace(line) ?? '');
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n');
  return text.trim() || null;
}

/** Names come from the bundled table first, since the source's own list is matched to the ids by position alone. */
function spendingCategories(row: UpstreamProject): ProjectRow['spending_categories'] {
  const names =
    row.spending_categories_desc == null
      ? []
      : decodeSourceText(row.spending_categories_desc).split('; ');
  const aligned = names.length === row.spending_categories?.length;
  return mapList(row.spending_categories, (id, index) => ({
    id,
    name:
      SPENDING_CATEGORY_BY_ID.get(id)?.name ?? (aligned ? collapseWhitespace(names[index]) : null),
  }));
}

/** A project row as a heading and a list, ending with a blank line. */
export function renderProjectRow(
  row: ProjectRow,
  fieldsNotRequested: readonly OptionalRowField[] = [],
): string[] {
  return [...headLines(row), ...bodyLines(row, new Set(fieldsNotRequested))];
}

/** A full record as a heading and a list, ending with a blank line. */
export function renderProjectRecord(record: ProjectRecord): string[] {
  return [
    ...headLines(record),
    `- **Direct cost:** ${usd(record.direct_cost)} · **Indirect cost:** ${usd(record.indirect_cost)}`,
    `- **Funders:** ${list(record.funding_ics, renderFunder)}`,
    `- **Award notice:** ${inline(record.award_notice_date)} · **Added to RePORTER:** ${inline(record.date_added)}`,
    `- **Congressional district:** ${inline(record.congressional_district)} · **Assistance listing:** ${inline(record.assistance_listing)}`,
    `- **Preferred terms:** ${list(record.preferred_terms, inline)}`,
    ...bodyLines(record),
    ...prose('Public health relevance', record.public_health_relevance),
  ];
}

function headLines(row: ProjectRow): string[] {
  const { administering_ic: ic, organization: org, study_section: section } = row;
  return [
    `### ${row.title === null ? `Title ${NOT_REPORTED}` : inline(row.title)}`,
    '',
    `- **Award number:** ${inline(row.project_num)} · **Core project number:** ${inline(row.core_project_num)} · **appl_id:** ${row.appl_id} · **Subproject id:** ${inline(row.subproject_id)}`,
    `- **Fiscal year:** ${row.fiscal_year} · **Award amount:** ${usd(row.award_amount)} · **Multiyear award:** ${yesNo(row.is_multiyear)} · **Budget period active:** ${yesNo(row.is_active)}`,
    `- **Activity code:** ${inline(row.activity_code)} · **Award type:** ${inline(row.award_type)} · **Funding mechanism:** ${inline(row.funding_mechanism)}`,
    `- **Investigators:** ${list(row.investigators, renderInvestigator)}`,
    org === null
      ? `- **Organization:** ${NOT_REPORTED}`
      : `- **Organization:** ${inline(org.name)} · **Department:** ${inline(org.department)} · **City:** ${inline(org.city)} · **State:** ${inline(org.state)} · **Country:** ${inline(org.country)} · **IPF code:** ${inline(org.ipf_code)} · **Type code:** ${inline(org.type_code)} · **Type name:** ${inline(org.type_name)} · **UEI:** ${inline(org.uei)}`,
    `- **Agency:** ${inline(row.agency_code)} · **Administering IC:** ${ic === null ? NOT_REPORTED : `${inline(ic.abbreviation)} (code ${inline(ic.code)}, name ${inline(ic.name)})`}`,
    `- **Project start:** ${inline(row.project_start)} · **Project end:** ${inline(row.project_end)} · **Budget start:** ${inline(row.budget_start)} · **Budget end:** ${inline(row.budget_end)}`,
    `- **Opportunity number:** ${inline(row.opportunity_number)} · **Study section:** ${section === null ? NOT_REPORTED : `${inline(section.code)} (name ${inline(section.name)})`}`,
    `- **RePORTER page:** ${row.url === null ? NOT_REPORTED : markdownLink('project details', row.url)}`,
  ];
}

/** Optional search fields: always rendered on full records, omitted on search rows when unrequested and null. */
function bodyLines(row: ProjectRow, omitted: ReadonlySet<OptionalRowField> = new Set()): string[] {
  const showCategories = !(omitted.has('spending_categories') && row.spending_categories === null);
  const showOfficers = !(omitted.has('program_officers') && row.program_officers === null);
  const showAbstract = !(omitted.has('abstract') && row.abstract === null);
  return [
    ...(showCategories
      ? [
          `- **Spending categories:** ${list(row.spending_categories, ({ id, name }) => `${inline(name)} (id ${id})`)}`,
        ]
      : []),
    ...(showOfficers
      ? [`- **Program officers:** ${list(row.program_officers, ({ name }) => inline(name))}`]
      : []),
    '',
    ...(showAbstract ? prose('Abstract', row.abstract) : []),
  ];
}

function renderInvestigator(person: NonNullable<ProjectRow['investigators']>[number]): string {
  return `${inline(person.name)} (profile id ${person.profile_id ?? NOT_REPORTED}, contact: ${yesNo(person.is_contact)})`;
}

function renderFunder(funder: NonNullable<ProjectRecord['funding_ics']>[number]): string {
  return `${inline(funder.abbreviation)} (name ${inline(funder.name)}, fiscal year ${funder.fiscal_year ?? NOT_REPORTED}) ${usd(funder.total_cost)}`;
}

function list<T>(items: readonly T[] | null, render: (item: T) => string): string {
  if (items === null) return NOT_REPORTED;
  return items.length === 0 ? 'none' : items.map(render).join('; ');
}

/** Applicant-written text under its label, quoted so that nothing in it reads as this server's own words. */
function prose(label: string, text: string | null): string[] {
  return text === null
    ? [`**${label}:** ${NOT_REPORTED}`, '']
    : [`**${label}** (written by the applicant):`, '', ...blockQuote(text), ''];
}
