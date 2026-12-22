/**
 * @fileoverview The investigator tool: finds the one person meant by a profile id or a name, and totals the
 * awards that name them. A name that fits several people returns them all, since picking one would put
 * someone else's funding under it.
 * @module mcp-server/tools/definitions/get-pi-portfolio
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import type { ToolGates } from '@/config/server-config.js';
import { aggregateAwards, type Dimension } from '@/services/funding/aggregate-awards.js';
import {
  AWARD_ROW_FIELDS,
  type AwardRow,
  includeFields,
  latestFirst,
  personName,
  toAwardRow,
} from '@/services/funding/award-row.js';
import {
  type Candidate,
  describeInvestigator,
  tallyCandidates,
} from '@/services/investigators/candidates.js';
import { type CallBudget, createCallBudget } from '@/services/reporter/call-budget.js';
import { readAllLinks } from '@/services/reporter/read-all-links.js';
import {
  getReporterService,
  MAX_PAGE_ROWS,
  PROJECT_WINDOW,
} from '@/services/reporter/reporter-service.js';
import type { ProjectCriteria, UpstreamProject } from '@/services/reporter/types.js';
import { countInput } from '../count-input.js';
import {
  fundingGroupSchema,
  fundingTotalsSchema,
  renderBreakdown,
  renderTotals,
} from '../funding-output.js';
import { clampedSchema, renderClamped } from '../input-notes.js';
import { MAX_PROFILE_ID, parseInvestigatorName } from '../investigator-name.js';
import { allOf, cell, inline, integer, NOT_REPORTED, table, usd, yesNo } from '../markdown-text.js';
import { optionalList, optionalText } from '../optional-input.js';
import { parseProjectId } from '../project-id.js';
import { projectRowSchema } from '../project-record.js';
import { UPSTREAM_ERRORS } from '../upstream-errors.js';

const NAME = 'nihreporter_get_pi_portfolio';

/** Pages read for a name, and again for the person's awards. */
const MAX_PAGES = 5;
const MAX_ROWS = MAX_PAGES * MAX_PAGE_ROWS;

/** Two pages of links. A person with more leads a center or a training grant, where the total says enough. */
const MAX_LINKS = 2 * MAX_PAGE_ROWS;

/** Enough to recognize a person by. Their portfolio lists the rest. */
const MAX_CANDIDATE_ORGANIZATIONS = 3;

const NAME_FIELDS = includeFields(['is_active', 'organization', 'principal_investigators']);

const PORTFOLIO_FIELDS = [...AWARD_ROW_FIELDS, ...includeFields(['principal_investigators'])];

function countOfAwardYears(count: number): string {
  return `${integer.format(count)} award-year${count === 1 ? '' : 's'}`;
}

/** The most candidates one answer lists. */
const MAX_CANDIDATES = 100;

const candidateLimit = countInput({
  name: 'candidate_limit',
  default: 10,
  cap: MAX_CANDIDATES,
  description: 'People to list for a name, the likeliest first.',
});

const projectLimit = countInput({
  name: 'project_limit',
  default: 25,
  cap: 500,
  description: 'Projects to list, the latest first. The totals always cover every project.',
});

const nameSchema = z
  .string()
  .nullable()
  .describe('First, middle, and last name on the latest award, or null when none is recorded.');

const organizationsAsContact = z
  .boolean()
  .describe(
    "True when the organizations are the person's own. False when they are the contact on none of these awards, so that the organizations are other people's.",
  );

const candidateSchema = z
  .object({
    profile_id: z
      .number()
      .int()
      .describe("NIH's id for the person. Send it as pi_profile_id to get their portfolio."),
    name: nameSchema,
    name_match: z
      .enum(['exact', 'partial'])
      .describe(
        'exact when the name equals the one asked for in every part given, partial when it only contains those parts.',
      ),
    organizations: z
      .array(z.string().describe('Name of one organization.'))
      .describe(
        `Organizations of the awards they are the contact investigator of, or of all their awards when there are none, the latest first and at most ${MAX_CANDIDATE_ORGANIZATIONS}.`,
      ),
    organizations_as_contact: organizationsAsContact,
    first_fiscal_year: z
      .number()
      .int()
      .describe('Earliest fiscal year among the award-years found by this name.'),
    last_fiscal_year: z.number().int().describe('Latest fiscal year among them.'),
    award_years: z
      .number()
      .int()
      .describe(
        'How many of them name this person, subprojects included. It can differ from totals.award_years, which leaves subprojects out and covers every year.',
      ),
    has_active_award: z
      .boolean()
      .describe('Whether the budget period of one of them has not ended.'),
  })
  .describe('One person the name can mean.');

const investigatorSchema = z.object({
  profile_id: z.number().int().describe("NIH's id for the person."),
  name: nameSchema,
  organizations: z
    .array(
      z
        .object({
          name: z.string().describe('Name of the organization on its latest award.'),
          first_fiscal_year: z.number().int().describe('Earliest fiscal year with an award there.'),
          last_fiscal_year: z.number().int().describe('Latest fiscal year with an award there.'),
        })
        .describe('One organization.'),
    )
    .describe(
      'Organizations of the awards they are the contact investigator of, subprojects included, or of all their awards when there are none. The latest first.',
    ),
  organizations_as_contact: organizationsAsContact,
});

const portfolioTotalsSchema = fundingTotalsSchema.extend({
  total_award_amount: fundingTotalsSchema.shape.total_award_amount.describe(
    'Full amount of every award that names the person, in nominal US dollars, or null when none has a published amount. RePORTER publishes no share per investigator, so this is not what they received.',
  ),
  subprojects_counted: fundingTotalsSchema.shape.subprojects_counted.describe(
    'Always 0 here: subprojects are left out of these totals, and subproject_award_years counts them.',
  ),
  contact_pi_amount: z
    .number()
    .nullable()
    .describe(
      'Part of total_award_amount from award-years where the person is the contact investigator, or null when none of those has a published amount.',
    ),
  other_role_amount: z
    .number()
    .nullable()
    .describe(
      'Part of total_award_amount from award-years where someone else is the contact investigator, or null when none of those has a published amount.',
    ),
});

const projectSchema = z
  .object({
    project_key: z
      .string()
      .describe(
        'Core project number of a grant, or full award number of a contract or other award.',
      ),
    title: projectRowSchema.shape.title,
    activity_code: projectRowSchema.shape.activity_code,
    administering_ic: z
      .string()
      .nullable()
      .describe(
        'Abbreviation of the institute or center that administers the project, or null when none is recorded.',
      ),
    role: z
      .enum(['contact', 'multi_pi'])
      .describe(
        'contact when the person is the contact investigator on the latest award-year, multi_pi when someone else is.',
      ),
    first_fiscal_year: z
      .number()
      .int()
      .describe('Earliest fiscal year in which the project names the person.'),
    last_fiscal_year: z.number().int().describe('Latest fiscal year in which it does.'),
    award_years: z.number().int().describe('Award-years of the project that name the person.'),
    total_award_amount: z
      .number()
      .nullable()
      .describe(
        'Full amount of those award-years in nominal US dollars, or null when none has a published amount.',
      ),
    is_active: z
      .boolean()
      .describe('Whether the budget period of one of those award-years has not ended.'),
  })
  .describe('One project. Its title, code, institute, and role are from its latest award-year.');

const coInvestigatorSchema = z
  .object({
    profile_id: z
      .number()
      .int()
      .nullable()
      .describe(
        "NIH's id for the person, or null when the awards give none and only the name tells them apart.",
      ),
    name: nameSchema,
    projects: z.number().int().describe('Distinct projects that name both people.'),
  })
  .describe('One other investigator.');

const publicationLinksSchema = z.object({
  total_links: z
    .number()
    .int()
    .describe('Links between these grants and articles. An article linked to two of them is two.'),
  distinct_pmids: z
    .number()
    .int()
    .nullable()
    .describe('Distinct articles among the links, or null unless complete is true.'),
  complete: z
    .boolean()
    .describe(`Whether every link was read, which is done only up to ${MAX_LINKS} of them.`),
});

type Project = z.infer<typeof projectSchema>;
type CoInvestigator = z.infer<typeof coInvestigatorSchema>;
type PublicationLinks = z.infer<typeof publicationLinksSchema>;

/** An award-year that names the person. */
interface NamedAward {
  award: AwardRow;
  isContact: boolean;
  row: UpstreamProject;
}

interface NameQuery {
  fiscalYears: number[] | undefined;
  name: string;
  orgName: string | undefined;
}

interface NameSearch {
  candidates: Candidate[];
  complete: boolean;
  /** The one person the name can mean, if there is just one. */
  only: Candidate | undefined;
  query: NameQuery;
  rowsMatched: number;
  rowsRead: number;
  unidentifiedRows: number;
}

/** What is returned about a person when there isn't one. */
const NO_PORTFOLIO = {
  investigator: null,
  totals: null,
  projects: [],
  project_count: null,
  by_administering_ic: [],
  by_fiscal_year: [],
  co_investigators: [],
  subproject_award_years: null,
  publication_links: null,
};

/** Reads up to {@link MAX_ROWS} award-years, subprojects included, newest application first. */
async function readAwards(criteria: ProjectCriteria, fields: readonly string[], call: CallBudget) {
  const { complete, rows, stoppedBy, total } = await getReporterService().readAllProjects(
    {
      criteria: { ...criteria, exclude_subprojects: false },
      fields,
      order: 'desc',
      maxPages: MAX_PAGES,
    },
    call,
  );
  if (stoppedBy) throw stoppedBy;
  return { complete, rows, total };
}

/** Finds the people a name can mean, and the one it does mean when nobody else fits as well. */
async function searchName(query: NameQuery, call: CallBudget): Promise<NameSearch> {
  const { fiscalYears, name, orgName } = query;
  const parsed = parseInvestigatorName(name);
  const { complete, rows, total } = await readAwards(
    {
      pi_names: [parsed.criterion],
      ...(orgName && { org_names: [orgName] }),
      ...(fiscalYears && { fiscal_years: fiscalYears }),
    },
    NAME_FIELDS,
    call,
  );
  const { candidates, unidentifiedRows } = tallyCandidates(rows, parsed);
  const exact = candidates.filter(({ name_match }) => name_match === 'exact');
  const [first, ...rest] = exact.length > 0 ? exact : candidates;
  return {
    candidates,
    complete,
    // Among unread rows there can be a namesake, however good this match looks.
    only: complete && rest.length === 0 ? first : undefined,
    query,
    rowsMatched: total,
    rowsRead: rows.length,
    unidentifiedRows,
  };
}

function aggregate(held: readonly NamedAward[], dimensions: readonly Dimension[] = []) {
  return aggregateAwards(
    held.map(({ award }) => award),
    dimensions,
  );
}

/** `held` is one project's award-years, the one to describe it by first. */
function toProject(key: string, held: readonly NamedAward[]): Project {
  const { totals } = aggregate(held);
  const years = held.map(({ award }) => award.fiscal_year);
  const latest = held[0];
  return {
    project_key: key,
    title: latest?.award.title ?? null,
    activity_code: latest?.award.activity_code ?? null,
    administering_ic: latest?.award.administering_ic ?? null,
    role: latest?.isContact ? 'contact' : 'multi_pi',
    first_fiscal_year: Math.min(...years),
    last_fiscal_year: Math.max(...years),
    award_years: totals.award_years,
    total_award_amount: totals.total_award_amount,
    is_active: totals.active_award_years > 0,
  };
}

function latestProjectFirst(a: Project, b: Project): number {
  return (
    b.last_fiscal_year - a.last_fiscal_year ||
    // A missing amount sorts below a published $0.
    (b.total_award_amount ?? -1) - (a.total_award_amount ?? -1) ||
    (a.project_key < b.project_key ? -1 : 1)
  );
}

/** Everyone else on the awards, whoever shares the most projects first, and among equals the most recent. */
function coInvestigatorsOf(profileId: number, awards: readonly NamedAward[]): CoInvestigator[] {
  const others = awards.flatMap(({ award, row }) =>
    (row.principal_investigators ?? [])
      .filter((person) => person.profile_id !== profileId)
      .map((person) => ({
        name: personName(person),
        profileId: person.profile_id ?? null,
        project: award.project_key,
      })),
  );
  const byPerson = Map.groupBy(others, ({ name, profileId: id }) => id ?? name);
  return [...byPerson]
    .flatMap(([person, seen]) =>
      person === null
        ? []
        : {
            profile_id: typeof person === 'number' ? person : null,
            name: seen.map(({ name }) => name).find(Boolean) ?? null,
            projects: new Set(seen.map(({ project }) => project)).size,
          },
    )
    .sort((a, b) => b.projects - a.projects);
}

/** Counts the articles linked to the grants among `awards`. Null when there is no grant. */
async function countLinks(
  awards: readonly NamedAward[],
  call: CallBudget,
): Promise<PublicationLinks | null> {
  const cores = new Set(
    awards.flatMap(({ award }) => {
      const id = parseProjectId(award.project_key);
      return id?.kind === 'grant' ? id.core : [];
    }),
  );
  if (cores.size === 0) return null;
  const { complete, links, total } = await readAllLinks(
    { core_project_nums: [...cores] },
    MAX_LINKS,
    call,
  );
  return {
    total_links: total,
    distinct_pmids: complete ? new Set(links.map(({ pmid }) => pmid)).size : null,
    complete,
  };
}

/** Where to see award-years that are left out of the figures. */
function howToList(profileId: number): string {
  return `nihreporter_search_projects with pi_profile_ids [${profileId}] and include_subprojects true`;
}

/** Reads and totals the awards of one person. Null when RePORTER names them on none. */
async function readPortfolio(profileId: number, call: CallBudget) {
  const { complete, rows, total } = await readAwards(
    { pi_profile_ids: [profileId] },
    PORTFOLIO_FIELDS,
    call,
  );
  const profile = describeInvestigator(profileId, rows);
  if (profile === null) return null;
  const { name, organizations, organizations_as_contact, profile_id } = profile;
  const investigator = { profile_id, name, organizations, organizations_as_contact };
  if (!complete) {
    return {
      guidance: [
        `RePORTER names this person on ${integer.format(total)} award-years, more than the ${integer.format(MAX_ROWS)} that can be read here, so nothing is totalled. To page through them, call ${howToList(profileId)}.`,
      ],
      portfolio: { ...NO_PORTFOLIO, investigator },
    };
  }

  const named = rows.toSorted(latestFirst).map((row): NamedAward => {
    const people = row.principal_investigators ?? [];
    return {
      award: toAwardRow(row),
      isContact: people.some((p) => p.profile_id === profileId && p.is_contact_pi === true),
      row,
    };
  });
  // The parent award's amount covers its subprojects, whether or not the parent names this person.
  const awards = named.filter(({ award }) => award.subproject_id === null);
  const subprojectCount = named.length - awards.length;

  const amountOf = (held: readonly NamedAward[]) => aggregate(held).totals.total_award_amount;
  const groupsBy = (dimension: Dimension) =>
    aggregate(awards, [dimension]).breakdowns.flatMap(({ groups }) => groups);
  const projects = [...Map.groupBy(awards, ({ award }) => award.project_key)]
    .map(([key, held]) => toProject(key, held))
    .sort(latestProjectFirst);

  const guidance: string[] = [];
  if (awards.length === 0) {
    guidance.push(
      'RePORTER names this person only on subprojects, whose money is inside their parent awards, so there are no totals.',
    );
  }
  if (subprojectCount > 0) {
    guidance.push(
      `Subprojects that name this person (${countOfAwardYears(subprojectCount)}) are in no figure here. To list them, call ${howToList(profileId)}.`,
    );
  }
  return {
    guidance,
    portfolio: {
      investigator,
      totals:
        awards.length === 0
          ? null
          : {
              ...aggregate(awards).totals,
              contact_pi_amount: amountOf(awards.filter(({ isContact }) => isContact)),
              other_role_amount: amountOf(awards.filter(({ isContact }) => !isContact)),
            },
      projects,
      project_count: projects.length,
      by_administering_ic: groupsBy('administering_ic'),
      by_fiscal_year: groupsBy('fiscal_year'),
      co_investigators: coInvestigatorsOf(profileId, awards),
      subproject_award_years: subprojectCount,
      publication_links: await countLinks(awards, call),
    },
  };
}

/** What the name search leaves uncertain, whatever it found. */
function unidentifiedGuidance({ unidentifiedRows }: NameSearch): string[] {
  if (unidentifiedRows === 0) return [];
  return [
    `The name is also on ${countOfAwardYears(unidentifiedRows)} without a profile id. Nothing says whose they are, so they are counted nowhere here. To see them, call nihreporter_search_projects with pi_name.`,
  ];
}

/** How to see the candidates that a list of `shown` leaves out. */
function howToSeeTheRest(shown: number): string {
  return shown < MAX_CANDIDATES
    ? 'Raise candidate_limit to see the rest.'
    : `No call lists more than ${MAX_CANDIDATES}, so add a first name, org_name, or fiscal_years to reach the others.`;
}

/** How sure the step from a name to `only` is, and what the portfolio covers beyond the search. `shown` is how many candidates are listed. */
function resolutionGuidance(search: NameSearch, only: Candidate, shown: number): string[] {
  const { candidates, query } = search;
  const others = candidates.length - 1;
  const narrowing = [
    ...(query.orgName ? ['org_name'] : []),
    ...(query.fiscalYears ? ['fiscal_years'] : []),
  ];
  const guidance: string[] = [];
  if (only.name_match === 'partial') {
    guidance.push(
      `No investigator is named exactly "${query.name}". This is the only one whose name contains every part of it, so check that it is the person meant.`,
    );
  } else if (others > 0) {
    guidance.push(
      `This is the only investigator named exactly "${query.name}". ${
        shown < candidates.length
          ? `${others} ${others === 1 ? 'other matches' : 'others match'} in part, and candidates lists ${shown - 1} of them. ${howToSeeTheRest(shown)}`
          : `candidates also lists ${others} whose name matches in part.`
      }`,
    );
  }
  if (narrowing.length > 0) {
    guidance.push(
      `${allOf.format(narrowing)} only narrowed the name search, so candidates counts only the award-years inside it, and someone outside it can share the name. This portfolio covers all of the person's awards.`,
    );
  }
  return [...guidance, ...unidentifiedGuidance(search)];
}

/** How to get from candidates to a person. `shown` is how many of them are listed. */
function ambiguityGuidance(search: NameSearch, shown: number): string[] {
  const { candidates, complete, rowsMatched, rowsRead } = search;
  const exact = candidates.filter(({ name_match }) => name_match === 'exact').length;
  const inSlices =
    rowsMatched > PROJECT_WINDOW
      ? `, a few fiscal_years at a time since a search reaches only its first ${integer.format(PROJECT_WINDOW)} rows`
      : '';
  return [
    complete
      ? `${candidates.length} investigators match this name, ${exact === 0 ? 'none' : exact} of them exactly. Pick one by organizations and years and call again with their profile_id as pi_profile_id.`
      : `This name matches ${countOfAwardYears(rowsMatched)} and only the newest ${integer.format(rowsRead)} were read, so people can be missing from candidates and their years and counts can be short. Add a first name, org_name, or fiscal_years, or call again with the profile_id of the right candidate as pi_profile_id. To list every match instead, walk nihreporter_search_projects with pi_name, include_subprojects true, and sort "appl_id"${inSlices}; its rows carry profile ids.`,
    ...(shown < candidates.length
      ? [`Only the first ${shown} are listed. ${howToSeeTheRest(shown)}`]
      : []),
    "Two entries can be one person, because NIH may have given someone more than one profile id. Each id's portfolio then covers only part of their awards.",
    ...unidentifiedGuidance(search),
  ];
}

function missGuidance(search: NameSearch): string[] {
  const { orgName } = search.query;
  return [
    'No investigator matched. Try the last name alone, or search by topic or organization with nihreporter_search_projects.',
    ...(orgName
      ? ['RePORTER may file the organization under another name, so also try without org_name.']
      : []),
    ...unidentifiedGuidance(search),
  ];
}

/** The fields that describe the name search. They are null when a profile id made one unnecessary. */
function searchFields(search: NameSearch | null, limit: number) {
  return {
    resolved_from_name: search?.only !== undefined,
    candidates_complete: search?.complete ?? null,
    rows_matched: search?.rowsMatched ?? null,
    rows_read: search?.rowsRead ?? null,
    candidates: (search?.candidates ?? []).slice(0, limit).map((candidate) => ({
      ...candidate,
      organizations: candidate.organizations
        .slice(0, MAX_CANDIDATE_ORGANIZATIONS)
        .map(({ name }) => name),
    })),
    candidate_count: search?.candidates.length ?? 0,
  };
}

/** A titled part of the answer, or one line that says it is empty. */
function section(title: string, lines: readonly string[]): string[] {
  return lines.length === 0 ? [`**${title}:** none`, ''] : [`### ${title}`, '', ...lines];
}

export function buildGetPiPortfolioTool(gates: ToolGates) {
  return tool(NAME, {
    description:
      "Profile an investigator's NIH funding: projects, amounts by year and institute, co-investigators, and how many articles are linked to the grants. Give a profile id, or a name to find it. A name shared by several people returns the candidates and never merges them. For the PMIDs themselves use nihreporter_get_publication_links.",
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },

    input: z.object({
      pi_profile_id: z
        .number()
        .int()
        .min(1)
        .max(MAX_PROFILE_ID)
        .optional()
        .describe(
          "NIH's id for the person, which is the profile_id of a candidate here or of an investigator on a search row. Send either this or pi_name.",
        ),
      pi_name: optionalText(
        '"Last, First" is best. "First Last" or a last name alone also works. It finds longer names that contain these parts too. Send either this or pi_profile_id.',
      ),
      org_name: optionalText(
        "Narrows a name search to awards of this organization, which is where the contact investigator works. Use RePORTER's name for it, or leading parts of its words. Not allowed with pi_profile_id.",
      ),
      fiscal_years: optionalList(z.number().int().min(1985), {
        max: 50,
        description:
          'Narrows a name search to awards of these fiscal years. The portfolio itself always covers every year. Not allowed with pi_profile_id.',
        itemDescription: 'Fiscal year, such as 2024.',
      }),
      candidate_limit: candidateLimit.schema(gates),
      project_limit: projectLimit.schema(gates),
    }),

    output: z.object({
      status: z
        .enum(['resolved', 'ambiguous', 'not_found'])
        .describe(
          'resolved when the answer is about one person, ambiguous when the name can mean several or matches too many awards to settle on one, with those seen in candidates, not_found when nobody matched.',
        ),
      guidance: z
        .string()
        .nullable()
        .describe('What to know about this answer or to do next, or null when there is nothing.'),
      resolved_from_name: z
        .boolean()
        .describe('True when a name led to one person, false when a profile id was sent.'),
      candidates_complete: z
        .boolean()
        .nullable()
        .describe(
          `Whether every award-year that matches the name was read. False above ${MAX_ROWS}, where a name is never resolved. Null when a profile id was sent.`,
        ),
      rows_matched: z
        .number()
        .int()
        .nullable()
        .describe(
          'Award-years that match the name, subprojects included, or null when a profile id was sent.',
        ),
      rows_read: z
        .number()
        .int()
        .nullable()
        .describe('How many of them were read, or null when a profile id was sent.'),
      candidates: z
        .array(candidateSchema)
        .describe(
          'People the name can mean: exact matches first, then the latest funded. Empty when a profile id was sent.',
        ),
      candidate_count: z.number().int().describe('People found for the name, listed or not.'),
      investigator: investigatorSchema
        .nullable()
        .describe('The person this answer is about, or null unless status is resolved.'),
      totals: portfolioTotalsSchema
        .nullable()
        .describe(
          'Totals over every award-year that names the person, subprojects left out. Null unless status is resolved, and when there is nothing to total or too much to read.',
        ),
      projects: z
        .array(projectSchema)
        .describe('Projects that name the person, by last fiscal year and then amount.'),
      project_count: z
        .number()
        .int()
        .nullable()
        .describe('Projects that name the person, listed or not, or null when they were not read.'),
      by_administering_ic: z
        .array(fundingGroupSchema)
        .describe('The totals by administering institute or center, the largest amount first.'),
      by_fiscal_year: z.array(fundingGroupSchema).describe('The totals by fiscal year, in order.'),
      co_investigators: z
        .array(coInvestigatorSchema)
        .describe('Everyone else named on those awards, whoever shares the most projects first.'),
      subproject_award_years: z
        .number()
        .int()
        .nullable()
        .describe(
          'Subproject award-years that name the person, which no figure here includes, or null when they were not read.',
        ),
      publication_links: publicationLinksSchema
        .nullable()
        .describe(
          'Articles linked to every grant that names the person, listed in projects or not, by anyone who worked on them, center and training grants included. This is not a count of papers by this person. Null when there is no grant to look up.',
        ),
      truncated: z
        .boolean()
        .describe('True when candidates or projects was cut at its limit. The counts never are.'),
    }),

    enrichment: { clamped: clampedSchema },
    enrichmentTrailer: { clamped: { render: renderClamped } },

    errors: [
      {
        reason: 'invalid_name',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'pi_name holds no letter.',
        recovery:
          'Send a name such as "Last, First", or a last name alone, and call nihreporter_get_pi_portfolio again.',
        thrownBy: 'service',
      },
      {
        reason: 'one_selector_required',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'Both pi_profile_id and pi_name were given, or neither.',
        recovery:
          'Send exactly one of pi_name and pi_profile_id. With only a name, send pi_name: if several people match, the answer lists them with their profile ids.',
      },
      {
        reason: 'conflicting_filters',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'org_name or fiscal_years was given with pi_profile_id.',
        recovery:
          'Drop org_name and fiscal_years when sending pi_profile_id. For a filtered view use nihreporter_search_projects with pi_profile_ids.',
      },
      ...UPSTREAM_ERRORS,
    ],

    async handler(input, ctx) {
      const call = createCallBudget(ctx);
      const candidateCount = candidateLimit.apply(input.candidate_limit, ctx, NAME);
      const projectCount = projectLimit.apply(input.project_limit, ctx, NAME);
      ctx.enrich({
        clamped: [candidateCount.clamped, projectCount.clamped].filter((cut) => cut !== null),
      });

      const { fiscal_years, org_name, pi_name, pi_profile_id } = input;
      if ((pi_name === undefined) === (pi_profile_id === undefined)) {
        throw ctx.fail(
          'one_selector_required',
          pi_name === undefined
            ? 'Neither pi_profile_id nor pi_name was given.'
            : 'Both pi_profile_id and pi_name were given.',
        );
      }
      if (pi_profile_id !== undefined && (org_name || fiscal_years)) {
        throw ctx.fail(
          'conflicting_filters',
          'org_name and fiscal_years narrow a name search, so neither goes with pi_profile_id.',
        );
      }

      const search =
        pi_name === undefined
          ? null
          : await searchName({ name: pi_name, orgName: org_name, fiscalYears: fiscal_years }, call);
      const found = searchFields(search, candidateCount.value);
      const candidatesCut = found.candidates.length < found.candidate_count;

      const profileId = pi_profile_id ?? search?.only?.profile_id;
      if (search && profileId === undefined) {
        const isMiss = search.complete && search.candidates.length === 0;
        return {
          status: isMiss ? ('not_found' as const) : ('ambiguous' as const),
          guidance: (isMiss
            ? missGuidance(search)
            : ambiguityGuidance(search, found.candidates.length)
          ).join(' '),
          ...found,
          ...NO_PORTFOLIO,
          truncated: candidatesCut,
        };
      }

      const read = profileId === undefined ? null : await readPortfolio(profileId, call);
      if (!read) {
        return {
          status: 'not_found' as const,
          guidance: `No investigator matched profile id ${profileId}. Send pi_name to find the right one, or copy it from an investigator on a nihreporter_search_projects row.`,
          ...found,
          ...NO_PORTFOLIO,
          truncated: candidatesCut,
        };
      }

      const { portfolio } = read;
      const guidance = [
        ...(search?.only ? resolutionGuidance(search, search.only, found.candidates.length) : []),
        ...read.guidance,
      ];
      const projects = portfolio.projects.slice(0, projectCount.value);
      return {
        status: 'resolved' as const,
        guidance: guidance.length > 0 ? guidance.join(' ') : null,
        ...found,
        ...portfolio,
        projects,
        truncated: candidatesCut || projects.length < portfolio.projects.length,
      };
    },

    format: (result) => {
      const { investigator, publication_links: publications, totals } = result;
      const notSearched = 'no name search';
      return [
        {
          type: 'text',
          text: [
            `## ${investigator === null ? 'Investigator not resolved' : inline(investigator.name)}`,
            '',
            `- **Status:** ${result.status} · **Resolved from a name:** ${yesNo(result.resolved_from_name)}`,
            `- **Award-years matching the name:** ${result.rows_matched ?? notSearched} · **Read:** ${result.rows_read ?? notSearched} · **Candidates complete:** ${result.candidates_complete === null ? notSearched : yesNo(result.candidates_complete)}`,
            `- **Truncated:** ${yesNo(result.truncated)}`,
            `- **Guidance:** ${result.guidance === null ? 'none' : inline(result.guidance)}`,
            '',
            ...section(
              'Investigator',
              investigator === null
                ? []
                : [
                    `- **Name:** ${inline(investigator.name)} · **Profile id:** ${investigator.profile_id}`,
                    `- **Organizations as contact:** ${yesNo(investigator.organizations_as_contact)}`,
                    `- **Organizations:** ${
                      investigator.organizations
                        .map(
                          (org) =>
                            `${inline(org.name)} (${org.first_fiscal_year} to ${org.last_fiscal_year})`,
                        )
                        .join('; ') || NOT_REPORTED
                    }`,
                    '',
                  ],
            ),
            ...section(
              `Candidates (${result.candidates.length} of ${result.candidate_count} shown)`,
              result.candidates.length === 0
                ? []
                : table(
                    [
                      'Profile id',
                      'Name',
                      'Match',
                      'Organizations',
                      'As contact',
                      'First fiscal year',
                      'Last fiscal year',
                      'Award-years',
                      'Active award',
                    ],
                    result.candidates.map((candidate) => [
                      String(candidate.profile_id),
                      cell(candidate.name),
                      candidate.name_match,
                      candidate.organizations.map(cell).join('; ') || NOT_REPORTED,
                      yesNo(candidate.organizations_as_contact),
                      String(candidate.first_fiscal_year),
                      String(candidate.last_fiscal_year),
                      String(candidate.award_years),
                      yesNo(candidate.has_active_award),
                    ]),
                  ),
            ),
            ...section(
              'Totals of the awards that name this person',
              totals === null
                ? []
                : [
                    ...renderTotals(totals),
                    `Of the total award amount, ${usd(totals.contact_pi_amount)} is from award-years with this person as contact investigator and ${usd(totals.other_role_amount)} from the others. These are whole awards, not this person's share.`,
                    '',
                  ],
            ),
            ...section(
              result.project_count === null
                ? 'Projects (not read)'
                : `Projects (${result.projects.length} of ${result.project_count} shown)`,
              result.projects.length === 0
                ? []
                : table(
                    [
                      'Project',
                      'Title',
                      'Activity code',
                      'Administering IC',
                      'Role',
                      'First fiscal year',
                      'Last fiscal year',
                      'Award-years',
                      'Total amount',
                      'Active',
                    ],
                    result.projects.map((project) => [
                      cell(project.project_key),
                      cell(project.title),
                      cell(project.activity_code),
                      cell(project.administering_ic),
                      project.role,
                      String(project.first_fiscal_year),
                      String(project.last_fiscal_year),
                      String(project.award_years),
                      usd(project.total_award_amount),
                      yesNo(project.is_active),
                    ]),
                  ),
            ),
            ...(['administering_ic', 'fiscal_year'] as const).flatMap((dimension) => {
              const groups = result[`by_${dimension}`];
              return renderBreakdown({
                dimension,
                groups,
                group_count: groups.length,
                shown: groups.length,
                counts_overlap: false,
              });
            }),
            ...section(
              `Co-investigators (${result.co_investigators.length})`,
              result.co_investigators.length === 0
                ? []
                : table(
                    ['Profile id', 'Name', 'Projects shared'],
                    result.co_investigators.map((person) => [
                      person.profile_id === null ? NOT_REPORTED : String(person.profile_id),
                      cell(person.name),
                      String(person.projects),
                    ]),
                  ),
            ),
            `**Subproject award-years left out:** ${result.subproject_award_years ?? 'not read'}`,
            '',
            publications === null
              ? '**Articles linked to these grants:** not looked up'
              : `**Articles linked to these grants, by anyone:** ${publications.total_links} links · **Distinct PMIDs:** ${publications.distinct_pmids ?? 'not counted'} · **All links read:** ${yesNo(publications.complete)}`,
          ].join('\n'),
        },
      ];
    },
  });
}
