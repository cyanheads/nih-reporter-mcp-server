/**
 * @fileoverview The single-award tool: one award-year in full, with the history and totals of the grant or
 * contract it belongs to, the grants that share its serial number, its subprojects, and its linked articles.
 * @module mcp-server/tools/definitions/get-project
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { ToolGates } from '@/config/server-config.js';
import { aggregateAwards } from '@/services/funding/aggregate-awards.js';
import {
  AWARD_ROW_FIELDS,
  cleanText,
  includeFields,
  latestFirst,
  toAwardRow,
} from '@/services/funding/award-row.js';
import { profileIdsOn } from '@/services/funding/cohort-reader.js';
import { type CallBudget, createCallBudget } from '@/services/reporter/call-budget.js';
import {
  getReporterService,
  MAX_PAGE_ROWS,
  PUBLICATION_WINDOW,
} from '@/services/reporter/reporter-service.js';
import type { UpstreamProject } from '@/services/reporter/types.js';
import { countInput } from '../count-input.js';
import { awardRowSchema, fundingTotalsSchema, renderTotals } from '../funding-output.js';
import { clampedSchema, renderClamped, renderNotice } from '../input-notes.js';
import { allOf, cell, inline, NOT_REPORTED, table, usd, yesNo } from '../markdown-text.js';
import { type ProjectId, parseProjectId } from '../project-id.js';
import {
  contactOf,
  PROJECT_RECORD_FIELDS,
  projectRecordSchema,
  renderProjectRecord,
  toProjectRecord,
  toProjectRow,
} from '../project-record.js';
import { UPSTREAM_ERRORS } from '../upstream-errors.js';

const NAME = 'nihreporter_get_project';

/** No serial number comes near this many award-years. Only a contract number cut short does. */
const MAX_HISTORY_PAGES = 4;

/** How many longer numbers to name when a contract number is found only as the start of others. */
const MAX_NAMED_NUMBERS = 5;

const HISTORY_FIELDS = [...AWARD_ROW_FIELDS, ...includeFields(['principal_investigators'])];

const SUBPROJECT_FIELDS = includeFields(['award_amount', 'project_title', 'subproject_id']);

const subprojectLimit = countInput({
  name: 'subproject_limit',
  default: 25,
  cap: 500,
  description:
    'Subprojects to list, from the latest fiscal years. Used only with include_subprojects.',
});

const publicationLimit = countInput({
  name: 'publication_limit',
  default: 25,
  cap: 500,
  description: 'PubMed ids to list, newest first.',
});

const record = projectRecordSchema.shape;

const contactPiSchema = z
  .string()
  .nullable()
  .describe('Contact principal investigator, or null when the row marks none.');

const historyItemSchema = projectRecordSchema
  .pick({
    fiscal_year: true,
    appl_id: true,
    project_num: true,
    award_type: true,
    award_amount: true,
    is_multiyear: true,
    is_active: true,
    budget_start: true,
    budget_end: true,
  })
  .extend({
    organization: awardRowSchema.shape.org_name,
    contact_pi: contactPiSchema,
  })
  .describe('One award-year.');

const relatedProjectSchema = z
  .object({
    core_project_num: z.string().describe('Core project number of the other grant.'),
    activity_code: record.activity_code,
    title: record.title,
    contact_pi: contactPiSchema,
    first_fiscal_year: z.number().int().describe('Earliest fiscal year with an award.'),
    last_fiscal_year: z.number().int().describe('Latest fiscal year with an award.'),
    shares_investigator: z
      .boolean()
      .nullable()
      .describe(
        'True when a profile id is on both grants, which suggests one grant under two activity codes. Null when either side has none to compare.',
      ),
  })
  .describe('One other grant. Its title, activity code, and contact are from its latest award.');

const subprojectSchema = projectRecordSchema
  .pick({
    appl_id: true,
    subproject_id: true,
    fiscal_year: true,
    title: true,
    award_amount: true,
  })
  .describe('One subproject in one fiscal year.');

const subprojectsSchema = z.object({
  total: z.number().int().describe('Subprojects in all fiscal years, each year counted.'),
  items: z.array(subprojectSchema).describe('Subprojects, latest fiscal year first.'),
  shown: z.number().int().describe('Subprojects listed here.'),
});

const publicationsSchema = z.object({
  total_links: z
    .number()
    .int()
    .nullable()
    .describe('Articles linked to the grant, or null for a contract.'),
  reachable_links: z
    .number()
    .int()
    .nullable()
    .describe(
      `How many of them paging can reach, at most the newest ${PUBLICATION_WINDOW}, or null for a contract.`,
    ),
  pmids: z.array(z.number().int().describe('One PubMed id.')).describe('PubMed ids, newest first.'),
  next_offset: z
    .number()
    .int()
    .nullable()
    .describe(
      'Offset to continue from in nihreporter_get_publication_links, or null when no more can be reached.',
    ),
});

type HistoryItem = z.infer<typeof historyItemSchema>;
type RelatedProject = z.infer<typeof relatedProjectSchema>;
type Subproject = z.infer<typeof subprojectSchema>;
type Subprojects = z.infer<typeof subprojectsSchema>;
type Publications = z.infer<typeof publicationsSchema>;

/** The award a history is read for: a grant across its years, or one exact number. */
type Family = Extract<ProjectId, { kind: 'grant' } | { kind: 'other' }>;

/** Every award-year that a number finds. */
type AwardYears = Pick<History, 'complete' | 'total'> & { rows: UpstreamProject[] };

interface History {
  /** False when the set was too large to read whole. */
  complete: boolean;
  /** Rows of other awards the lookup returned with it. */
  others: UpstreamProject[];
  own: UpstreamProject[];
  /** Award-years the lookup matched. */
  total: number;
}

const NO_HISTORY: History = { complete: true, others: [], own: [], total: 0 };

interface Located {
  /** Undefined on a miss. */
  award: UpstreamProject | undefined;
  /** Null when there is no number to read a history by, or several grants have the one asked for. */
  family: Family | null;
  history: History;
  /** Whether `award` is the one asked for, and not the latest in its place. */
  isExact: boolean;
  /** Number the history is read by. For one without an activity code that no grant has, the number looked up. */
  resolvedAs: string | null;
}

/** The number every row of the award carries. */
function numberOf(family: Family): string {
  return family.kind === 'grant' ? family.core : family.projectNum;
}

/** A number as `parseProjectId` reads it. Some contracts are on file with a space inside theirs. */
function compact(projectNum: string | null | undefined): string {
  return (projectNum ?? '').replace(/\s+/g, '').toUpperCase();
}

/**
 * What a number outside the grant format is looked up by: the part before its slash, as in
 * `HHSP233201500059I/ HHSP23337010T`. The source doesn't find that one by its whole number, but it does
 * answer with every number that starts with the part it was sent. A slash with nothing before it stays, since
 * an empty value is no filter at all.
 */
function openingOf(projectNum: string): string {
  return compact(projectNum).replace(/(?<=[^/])\/.*/, '');
}

/** The award a row belongs to, or null when it has no number to look up. */
function familyOf(row: UpstreamProject): Family | null {
  const { core_project_num, project_num } = toAwardRow(row);
  const core = core_project_num === null ? null : parseProjectId(core_project_num);
  if (core?.kind === 'grant') return core;
  return project_num === null ? null : { kind: 'other', projectNum: project_num };
}

async function readRecord(applId: number, call: CallBudget): Promise<UpstreamProject | undefined> {
  const { rows } = await getReporterService().searchProjects(
    { criteria: { appl_ids: [applId] }, fields: PROJECT_RECORD_FIELDS, limit: 1 },
    call,
  );
  return rows[0];
}

/**
 * Reads every award-year whose number starts with `number`, or does from its institute code on. The source has a
 * filter by institute and serial number too, but it never finds a contract.
 */
async function readAwardYears(number: string, call: CallBudget): Promise<AwardYears> {
  const { complete, rows, stoppedBy, total } = await getReporterService().readAllProjects(
    {
      criteria: { project_nums: [number], exclude_subprojects: true },
      fields: HISTORY_FIELDS,
      maxPages: MAX_HISTORY_PAGES,
      maxTotal: MAX_HISTORY_PAGES * MAX_PAGE_ROWS,
    },
    call,
  );
  if (stoppedBy) throw stoppedBy;
  return { complete, rows, total };
}

/** Tells the award-years of `family` from those of the other awards found with them. */
function historyOf(family: Family, { complete, rows, total }: AwardYears): History {
  const wanted = compact(numberOf(family));
  const field = family.kind === 'grant' ? 'core_project_num' : 'project_num';
  const { others = [], own = [] } = Object.groupBy(rows, (row) =>
    compact(row[field]) === wanted ? 'own' : 'others',
  );
  return { complete, others, own, total };
}

/**
 * Reads every award-year of `family`, subprojects aside. A grant is looked up by institute and serial number,
 * which also finds it under other activity codes. Any other number is picked out of those that open like it.
 */
async function readHistory(family: Family, call: CallBudget): Promise<History> {
  const number =
    family.kind === 'grant' ? `${family.icCode}${family.serial}` : openingOf(family.projectNum);
  return historyOf(family, await readAwardYears(number, call));
}

/** The history of the one grant that has a number without its activity code. None is picked among several. */
async function readShortHistory(
  { number }: Extract<ProjectId, { kind: 'short' }>,
  call: CallBudget,
): Promise<Pick<Located, 'family' | 'history' | 'resolvedAs'>> {
  const found = await readAwardYears(number, call);
  const grants = Map.groupBy(found.rows, (row) => {
    const family = familyOf(row);
    return family?.kind === 'grant' && `${family.icCode}${family.serial}` === number
      ? family.core
      : null;
  });
  grants.delete(null);
  const [first, ...rest] = [...grants.values()].flatMap(([row]) => (row && familyOf(row)) ?? []);
  if (first && rest.length === 0) {
    return { family: first, history: historyOf(first, found), resolvedAs: numberOf(first) };
  }
  return {
    family: null,
    history: { ...found, others: [...grants.values()].flat(), own: [] },
    resolvedAs: first ? null : number,
  };
}

function newestFirst(a: UpstreamProject, b: UpstreamProject): number {
  return b.fiscal_year - a.fiscal_year || b.appl_id - a.appl_id;
}

/** Finds the award-year to show and reads the history it belongs to. */
async function locate(id: ProjectId, call: CallBudget): Promise<Located> {
  if (id.kind === 'appl_id') {
    const award = await readRecord(id.applId, call);
    const family = award ? familyOf(award) : null;
    const history = family ? await readHistory(family, call) : NO_HISTORY;
    // An award whose number leads to no row is still an award-year of its own. A subproject is part of another.
    const standsAlone = award && !cleanText(award.subproject_id) && history.own.length === 0;
    return {
      award,
      family,
      history: standsAlone ? { ...history, own: [award] } : history,
      isExact: true,
      resolvedAs: family && numberOf(family),
    };
  }

  const { family, history, resolvedAs } =
    id.kind === 'short'
      ? await readShortHistory(id, call)
      : { family: id, history: await readHistory(id, call), resolvedAs: numberOf(id) };
  const asked = id.projectNum;
  // By its end, since a number typed without its type digit doesn't say which type it means.
  const named =
    asked === null ? [] : history.own.filter((row) => compact(row.project_num).endsWith(asked));
  const isExact = named.length > 0;
  const [chosen] = (isExact ? named : history.own).toSorted(latestFirst);
  const award = chosen && (await readRecord(chosen.appl_id, call));
  if (chosen && !award) {
    throw serviceUnavailable('NIH RePORTER changed this award while it was being read.', {
      reason: 'upstream_unavailable',
    });
  }
  return { award, family, history, isExact, resolvedAs };
}

function toHistoryItem(row: UpstreamProject): HistoryItem {
  const award = toProjectRecord(row);
  return {
    fiscal_year: award.fiscal_year,
    appl_id: award.appl_id,
    project_num: award.project_num,
    award_type: award.award_type,
    award_amount: award.award_amount,
    is_multiyear: award.is_multiyear,
    is_active: award.is_active,
    budget_start: award.budget_start,
    budget_end: award.budget_end,
    organization: award.organization?.name ?? null,
    contact_pi: contactOf(award),
  };
}

/** Other grants with the same institute and serial number, the latest first. */
function relatedProjects({ others, own }: History): RelatedProject[] {
  const ownIds = profileIdsOn(own);
  const byCore = Map.groupBy(others, (row) => cleanText(row.core_project_num));
  return [...byCore]
    .flatMap(([core, rows]) => {
      const [latest] = rows.toSorted(latestFirst);
      if (core === null || !latest) return [];
      const { activity_code, investigators, title } = toProjectRow(latest);
      const years = rows.map((row) => row.fiscal_year);
      const ids = profileIdsOn(rows);
      return {
        core_project_num: core,
        activity_code,
        title,
        contact_pi: contactOf({ investigators }),
        first_fiscal_year: Math.min(...years),
        last_fiscal_year: Math.max(...years),
        shares_investigator:
          ownIds.size === 0 || ids.size === 0 ? null : !ownIds.isDisjointFrom(ids),
      };
    })
    .sort((a, b) => b.last_fiscal_year - a.last_fiscal_year);
}

/** Lists the subprojects of every year, since a center's come and go. */
async function readSubprojects(
  family: Family,
  limit: number,
  call: CallBudget,
): Promise<Subprojects> {
  const { rows, total } = await getReporterService().searchProjects(
    {
      criteria: { project_nums: [numberOf(family)], sub_project_only: true },
      fields: SUBPROJECT_FIELDS,
      sort: { field: 'fiscal_year', order: 'desc' },
      limit,
    },
    call,
  );
  const items = rows.map((row) => {
    const { appl_id, award_amount, fiscal_year, subproject_id, title } = toProjectRow(row);
    return { appl_id, subproject_id, fiscal_year, title, award_amount };
  });
  return { total, shown: items.length, items };
}

async function readPublications(
  family: Family,
  limit: number,
  call: CallBudget,
): Promise<Publications> {
  if (family.kind !== 'grant') {
    return { total_links: null, reachable_links: null, pmids: [], next_offset: null };
  }
  const { links, total } = await getReporterService().searchPublications(
    { criteria: { core_project_nums: [family.core] }, limit },
    call,
  );
  const reachable = Math.min(total, PUBLICATION_WINDOW);
  return {
    total_links: total,
    reachable_links: reachable,
    pmids: links.map(({ pmid }) => pmid),
    next_offset: links.length > 0 && links.length < reachable ? links.length : null,
  };
}

/** What was corrected or filled in to read the number. A number that lost a digit can be another real grant. */
function readingNote(id: ProjectId): string[] {
  return 'note' in id && id.note ? [id.note] : [];
}

/** How to go on from a number that several grants have. */
function sharedGuidance(
  { number }: Extract<ProjectId, { kind: 'short' }>,
  related: readonly RelatedProject[],
): string {
  const grants = allOf.format(related.map(({ core_project_num }) => core_project_num));
  return `${related.length} grants have the number ${number}: ${grants}. related_projects says what each one is. Send the one you mean whole. To total them together, call nihreporter_analyze_funding with all of them in project_nums.`;
}

/** What to do about a number with no record. */
function missGuidance(input: string, family: Family | null, history: History): string {
  const similar = new Set(
    history.others.toSorted(newestFirst).flatMap((row) => cleanText(row.project_num) ?? []),
  );
  if (family?.kind === 'other' && similar.size > 0) {
    const named = allOf.format(
      [...similar].slice(0, MAX_NAMED_NUMBERS).map((number) => `"${number}"`),
    );
    return history.complete
      ? `No award was found under exactly ${input}, but RePORTER matches it to ${history.total} award-years under longer or similar numbers, such as ${named}. Send one of those whole.`
      : `RePORTER matches ${input} to ${history.total} award-years under longer or similar numbers, too many to look through for one filed under exactly that. They include ${named}. Send one of those whole, or more of the number.`;
  }
  const miss = `RePORTER holds no record for ${input}. It doesn't say whether the number was never assigned, never funded, or mistyped. Check the number, or search by title or investigator with nihreporter_search_projects.`;
  return family?.kind === 'grant' && history.others.length > 0
    ? `${miss} related_projects lists what it has under the same institute and serial number.`
    : miss;
}

/** Points at grants that are probably this one under another activity code. */
function relatedGuidance(related: readonly RelatedProject[]): string[] {
  const likely = related
    .filter(({ shares_investigator }) => shares_investigator)
    .map(({ core_project_num }) => core_project_num);
  if (likely.length === 0) return [];
  return [
    likely.length === 1
      ? `${likely[0]} has the same institute and serial number and an investigator in common, so it is probably the same grant under another activity code. This history leaves it out. To total them together, call nihreporter_analyze_funding with both in project_nums.`
      : `${allOf.format(likely)} have the same institute and serial number and an investigator in common, so they are probably the same grant under other activity codes. This history leaves them out. To total them together, call nihreporter_analyze_funding with all of them in project_nums.`,
  ];
}

/** What the record found can't say about how it answers the question. */
function matchGuidance(
  id: ProjectId,
  { award, family, history, isExact }: Located,
  related: readonly RelatedProject[],
  publications: Publications | null,
): string[] {
  const guidance = readingNote(id);
  if (cleanText(award?.subproject_id)) {
    guidance.push(
      history.own.length > 0
        ? "This appl_id is one subproject of a larger award. The history and totals are the parent award's, whose amounts already cover its subprojects."
        : `This appl_id is one subproject of a larger award, and RePORTER has no record of that award${family ? ` under ${numberOf(family)}` : ''}, so there is no history to total.`,
    );
  }
  if (family?.kind === 'grant' && id.kind !== 'appl_id' && !isExact && id.projectNum !== null) {
    guidance.push(
      `RePORTER holds no award numbered ${id.projectNum}, so the latest award of ${family.core} is shown. funding_history lists the others.`,
    );
  }
  if (!history.complete) {
    guidance.push(
      `RePORTER matches ${history.total} award-years to this number, too many to read here, so funding_history is incomplete and totals are left out.`,
    );
  }
  guidance.push(...relatedGuidance(related));
  if (family && publications?.total_links === null) {
    guidance.push(
      `RePORTER files article links by core project number, which only a grant has to itself, so none are listed for ${numberOf(family)}.`,
    );
  }
  return guidance;
}

/** Where to read the rest of each list that was cut. */
function continuationNotices(
  family: Family | null,
  subprojects: Subprojects | null,
  publications: Publications | null,
): string[] {
  if (family?.kind !== 'grant') return [];
  const notices: string[] = [];
  if (subprojects && subprojects.shown < subprojects.total) {
    notices.push(
      `${subprojects.total} subprojects are on record. To page through them, call nihreporter_search_projects with project_nums ["${family.core}"] and include_subprojects true.`,
    );
  }
  if (publications?.next_offset) {
    notices.push(
      `${publications.total_links} PMIDs are linked. Continue with nihreporter_get_publication_links, projects ["${family.core}"], offset ${publications.next_offset}.`,
    );
  }
  return notices;
}

function renderHistory(items: readonly HistoryItem[]): string[] {
  if (items.length === 0) return ['No award-years.', ''];
  return table(
    [
      'Fiscal year',
      'appl_id',
      'Award number',
      'Award type',
      'Award amount',
      'Multiyear',
      'Active',
      'Budget start',
      'Budget end',
      'Organization',
      'Contact PI',
    ],
    items.map((item) => [
      String(item.fiscal_year),
      String(item.appl_id),
      cell(item.project_num),
      cell(item.award_type),
      usd(item.award_amount),
      yesNo(item.is_multiyear),
      yesNo(item.is_active),
      cell(item.budget_start),
      cell(item.budget_end),
      cell(item.organization),
      cell(item.contact_pi),
    ]),
  );
}

function renderRelated(items: readonly RelatedProject[]): string[] {
  if (items.length === 0) return ['None.', ''];
  return table(
    [
      'Core project number',
      'Activity code',
      'First fiscal year',
      'Last fiscal year',
      'Shares an investigator',
      'Contact PI',
      'Title',
    ],
    items.map((item) => [
      cell(item.core_project_num),
      cell(item.activity_code),
      String(item.first_fiscal_year),
      String(item.last_fiscal_year),
      item.shares_investigator === null ? 'cannot be compared' : yesNo(item.shares_investigator),
      cell(item.contact_pi),
      cell(item.title),
    ]),
  );
}

function renderSubprojects(items: readonly Subproject[]): string[] {
  if (items.length === 0) return [];
  return table(
    ['Fiscal year', 'Subproject id', 'appl_id', 'Award amount', 'Title'],
    items.map((item) => [
      String(item.fiscal_year),
      cell(item.subproject_id),
      String(item.appl_id),
      usd(item.award_amount),
      cell(item.title),
    ]),
  );
}

export function buildGetProjectTool(gates: ToolGates) {
  return tool(NAME, {
    description:
      'Read one NIH grant or contract in full: abstract, investigators, program officers, study section, costs, its award history across fiscal years, and linked PubMed ids. Accepts a core project number, a full award number, an application id, or a whole contract number, and grant numbers the way papers cite them.',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },

    input: z.object({
      project: z
        .string()
        .describe(
          'A core project number (R01CA240638) for the latest award, an award number (5R01CA240638-03) for that one, or an appl_id (10380906) or its RePORTER page address. The ways papers write a grant work too, such as NIH R01 CA-240638, P30 CA16042, or CA240638 without its activity code. A contract number has to be whole, as project_num gives it on a search row.',
        ),
      include_subprojects: z
        .boolean()
        .default(false)
        .describe('Also list the subprojects of a multi-project center, across all its years.'),
      subproject_limit: subprojectLimit.schema(gates),
      include_publications: z
        .boolean()
        .default(true)
        .describe('Also list the PubMed articles linked to the grant.'),
      publication_limit: publicationLimit.schema(gates),
    }),
    inputAliases: { project_num: 'project', core_project_num: 'project', appl_id: 'project' },

    output: z.object({
      found: z.boolean().describe('Whether RePORTER holds a record for the project asked for.'),
      guidance: z
        .string()
        .nullable()
        .describe('What to know about the match or to try next, or null when there is nothing.'),
      query: z
        .object({
          input: z.string().describe('Project as given.'),
          kind: z
            .enum(['appl_id', 'grant', 'short', 'other'])
            .describe(
              'What it was read as. short is a grant number without its activity code, and other is a contract or another number outside the grant format. An older contract numbered like a grant is read as one.',
            ),
          resolved_as: z
            .string()
            .nullable()
            .describe(
              'Number that funding_history and totals cover: the core project number of a grant, or the whole number of any other award. On a miss, the number looked up. Null when an appl_id has no record, and when several grants have a short number.',
            ),
        })
        .describe('How the input was read.'),
      record_match: z
        .enum(['exact', 'latest'])
        .nullable()
        .describe(
          'exact when project carries the award number or appl_id asked for, latest when it is the most recent award instead, or null on a miss.',
        ),
      project: projectRecordSchema
        .nullable()
        .describe('One award-year in full, or null on a miss.'),
      funding_history: z
        .array(historyItemSchema)
        .describe('Every award-year under resolved_as, newest first, without subprojects.'),
      totals: fundingTotalsSchema
        .nullable()
        .describe(
          'Totals over funding_history. Null when it is empty, and when it could not be read whole.',
        ),
      related_projects: z
        .array(relatedProjectSchema)
        .describe(
          'Other grants with the same institute and serial number, which funding_history and totals leave out. When several have a short number, all of them. A grant keeps its serial number when its activity code changes, as from K99 to R00, but an unrelated grant or older contract can have it too. Always empty for a number outside the grant format.',
        ),
      subprojects: subprojectsSchema
        .nullable()
        .describe(
          "Subprojects of the award, whose amounts are already inside their parent's. Null unless asked for, and on a miss.",
        ),
      publications: publicationsSchema
        .nullable()
        .describe(
          'Articles linked to the grant in any year. Null when include_publications is false, and on a miss.',
        ),
      truncated: z
        .boolean()
        .describe('True when a list here is shorter than what RePORTER holds for it.'),
    }),

    enrichment: {
      clamped: clampedSchema,
      notice: z.string().optional().describe('How to read the rest of a list that was cut.'),
    },
    enrichmentTrailer: {
      clamped: { render: renderClamped },
      notice: { render: renderNotice },
    },

    errors: [
      {
        reason: 'invalid_identifier',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'The value is not an award number, a core project number, a contract number, or an appl_id, or it holds more than one.',
        recovery:
          'Send one number: a core number such as R01CA240638, an award number such as 5R01CA240638-03, an appl_id, or a contract number copied whole from project_num. Find one with nihreporter_search_projects.',
      },
      ...UPSTREAM_ERRORS,
    ],

    async handler(input, ctx) {
      const call = createCallBudget(ctx);
      const subprojectCount = subprojectLimit.apply(input.subproject_limit, ctx, NAME);
      const publicationCount = publicationLimit.apply(input.publication_limit, ctx, NAME);
      ctx.enrich({ clamped: [...subprojectCount.clamped, ...publicationCount.clamped] });

      const given = input.project.trim();
      const id = parseProjectId(given);
      if (id === null) {
        throw ctx.fail(
          'invalid_identifier',
          `"${given}" can't be read as a project number or an appl_id.`,
        );
      }

      const located = await locate(id, call);
      const { award, family, history } = located;
      const query = {
        input: given,
        kind: id.kind,
        resolved_as: located.resolvedAs,
      };
      const related =
        family?.kind === 'grant' || id.kind === 'short' ? relatedProjects(history) : [];
      if (!award) {
        const isShared = id.kind === 'short' && related.length > 0;
        const guidance = isShared
          ? sharedGuidance(id, related)
          : missGuidance(given, family, history);
        return {
          found: false,
          guidance: [...readingNote(id), guidance].join(' '),
          query,
          record_match: null,
          project: null,
          funding_history: [],
          totals: null,
          related_projects: related,
          subprojects: null,
          publications: null,
          truncated: false,
        };
      }

      const subprojects =
        family && input.include_subprojects
          ? await readSubprojects(family, subprojectCount.value, call)
          : null;
      const publications =
        family && input.include_publications
          ? await readPublications(family, publicationCount.value, call)
          : null;

      const guidance = matchGuidance(id, located, related, publications);
      const notices = continuationNotices(family, subprojects, publications);
      if (notices.length > 0) ctx.enrich.notice(notices.join(' '));

      return {
        found: true,
        guidance: guidance.length > 0 ? guidance.join(' ') : null,
        query,
        record_match: located.isExact ? ('exact' as const) : ('latest' as const),
        project: toProjectRecord(award),
        funding_history: history.own.toSorted(newestFirst).map(toHistoryItem),
        totals:
          history.complete && history.own.length > 0
            ? aggregateAwards(history.own.map(toAwardRow), []).totals
            : null,
        related_projects: related,
        subprojects,
        publications,
        truncated:
          !history.complete ||
          (subprojects?.total ?? 0) > (subprojects?.shown ?? 0) ||
          (publications?.total_links ?? 0) > (publications?.pmids.length ?? 0),
      };
    },

    format: ({
      found,
      funding_history,
      guidance,
      project,
      publications,
      query,
      record_match,
      related_projects,
      subprojects,
      totals,
      truncated,
    }) => [
      {
        type: 'text',
        text: [
          `## ${inline(query.resolved_as ?? query.input)}`,
          '',
          `- **Found:** ${yesNo(found)}`,
          `- **Asked for:** ${inline(query.input)}, read as ${query.kind}, resolved as ${query.resolved_as === null ? 'nothing' : inline(query.resolved_as)}`,
          `- **Record match:** ${record_match ?? 'none'}`,
          `- **Truncated:** ${yesNo(truncated)}`,
          `- **Guidance:** ${guidance === null ? 'none' : inline(guidance)}`,
          '',
          ...(project === null ? [] : renderProjectRecord(project)),
          '### Funding history',
          '',
          ...renderHistory(funding_history),
          '### Totals over the funding history',
          '',
          ...(totals === null ? ['None.', ''] : renderTotals(totals)),
          '### Related projects',
          '',
          ...renderRelated(related_projects),
          '### Subprojects',
          '',
          ...(subprojects === null
            ? ['Not listed.', '']
            : [
                `${subprojects.shown} of ${subprojects.total} shown.`,
                '',
                ...renderSubprojects(subprojects.items),
              ]),
          '### Linked articles',
          '',
          ...(publications === null
            ? ['Not listed.']
            : [
                `- **Total links:** ${publications.total_links ?? NOT_REPORTED}`,
                `- **Reachable links:** ${publications.reachable_links ?? NOT_REPORTED}`,
                `- **PMIDs:** ${publications.pmids.length === 0 ? 'none' : publications.pmids.join(', ')}`,
                `- **Next offset:** ${publications.next_offset ?? 'none'}`,
              ]),
        ].join('\n'),
      },
    ],
  });
}
