/**
 * @fileoverview The link tool: the PubMed ids RePORTER links to each grant, or the grants it links to each
 * article. The source records only that a link exists, so what a missing one doesn't prove is said here.
 * @module mcp-server/tools/definitions/get-publication-links
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import type { ToolGates } from '@/config/server-config.js';
import { includeFields, toAwardRow } from '@/services/funding/award-row.js';
import { type CallBudget, createCallBudget } from '@/services/reporter/call-budget.js';
import { readAllLinks } from '@/services/reporter/read-all-links.js';
import {
  getReporterService,
  MAX_PAGE_ROWS,
  PUBLICATION_WINDOW,
  type PublicationLink,
} from '@/services/reporter/reporter-service.js';
import { countInput } from '../count-input.js';
import { awardRowSchema } from '../funding-output.js';
import { clampedSchema, renderClamped, renderNotice } from '../input-notes.js';
import { inline, integer, NOT_REPORTED, yesNo } from '../markdown-text.js';
import { optionalList } from '../optional-input.js';
import { type ProjectId, parseProjectId } from '../project-id.js';
import { contactOf, type ProjectRow, projectRowSchema, toProjectRow } from '../project-record.js';
import { UPSTREAM_ERRORS } from '../upstream-errors.js';

const NAME = 'nihreporter_get_publication_links';

/** Each project is a paced request of its own, so more than this would hold up everyone in the shared queue. */
const MAX_PROJECTS_READ = 10;

/** An id alone, after "PMID:", or in the address of its PubMed page. No PMID has more than eight digits today. */
const PMID =
  /^(?:PMID\s*:?\s*)?(\d{1,9})$|^(?:https?:\/\/)?pubmed\.ncbi\.nlm\.nih\.gov\/(\d{1,9})(?:[/?#].*)?$/i;

const GRANT_FIELDS = includeFields([
  'agency_ic_admin',
  'organization',
  'principal_investigators',
  'project_title',
]);

const limitInput = countInput({
  name: 'limit',
  default: 100,
  cap: 500,
  description:
    'PubMed ids to list for each project, newest first. Use 1 to read only total_links. No effect with pmids.',
});

const projectLinksSchema = z
  .object({
    input: z.string().describe('Project as given.'),
    core_project_num: z
      .string()
      .nullable()
      .describe(
        'Core project number the links are filed under, which covers every year of the grant. Null for a contract and for an appl_id with no record.',
      ),
    total_links: z
      .number()
      .int()
      .nullable()
      .describe(
        'Articles linked to the grant. Null, which is not zero, when core_project_num is null and none could be looked up.',
      ),
    reachable_links: z
      .number()
      .int()
      .nullable()
      .describe(
        `How many of them paging can reach, at most the newest ${PUBLICATION_WINDOW}, or null when none could be looked up.`,
      ),
    pmids: z
      .array(z.number().int().describe('One PubMed id.'))
      .describe('PubMed ids on this page, newest first.'),
    next_offset: z
      .number()
      .int()
      .nullable()
      .describe('Offset of the next page for this project, or null when no more can be reached.'),
    guidance: z
      .string()
      .nullable()
      .describe('What to know about this answer, or null when there is nothing.'),
  })
  .describe('One project and its articles.');

const linkedGrantSchema = z
  .object({
    core_project_num: z.string().describe('Core project number of the grant.'),
    latest_appl_id: z
      .number()
      .int()
      .describe(
        "The grant's latest application by NIH's count, which can be a supplement. The other fields describe it.",
      ),
    latest_fiscal_year: z
      .number()
      .int()
      .nullable()
      .describe('Fiscal year of that application, or null when RePORTER did not return it.'),
    title: projectRowSchema.shape.title,
    contact_pi: z
      .string()
      .nullable()
      .describe('Contact principal investigator, or null when none is recorded.'),
    organization: awardRowSchema.shape.org_name,
    administering_ic: awardRowSchema.shape.administering_ic,
  })
  .describe('One grant.');

const articleSchema = z
  .object({
    pmid: z.number().int().describe('PubMed id.'),
    linked: z
      .boolean()
      .nullable()
      .describe(
        'Whether RePORTER links a grant to the article. Null when not every link could be read and none was seen for it.',
      ),
    grants: z.array(linkedGrantSchema).describe('Grants linked to the article.'),
  })
  .describe('One article and its grants.');

type ProjectLinks = z.infer<typeof projectLinksSchema>;
type LinkedGrant = z.infer<typeof linkedGrantSchema>;
type Article = z.infer<typeof articleSchema>;

/** One input and what it was read as. */
interface Reading<T> {
  input: string;
  value: T;
}

/** A project the caller named, once an appl_id has been traced to its number. */
interface NamedProject {
  /** Null when there is no core number to look links up by. */
  core: string | null;
  input: string;
  isOnRecord: boolean;
  /** What tells it apart from the others: its own number, or the appl_id when that led to none. */
  key: string;
}

function readPmid(input: string): number | null {
  const [, plain, fromAddress] = PMID.exec(input) ?? [];
  return Number(plain ?? fromAddress) || null;
}

/** The project number of each application, by appl_id. One request covers them all. */
async function readProjectNumbers(
  ids: readonly Reading<ProjectId>[],
  call: CallBudget,
): Promise<ReadonlyMap<number, string>> {
  const applIds = new Set(
    ids.flatMap(({ value }) => (value.kind === 'appl_id' ? value.applId : [])),
  );
  if (applIds.size === 0) return new Map();
  const { rows } = await getReporterService().searchProjects(
    {
      criteria: { appl_ids: [...applIds] },
      fields: includeFields(['core_project_num', 'project_num']),
      limit: applIds.size,
    },
    call,
  );
  return new Map(rows.map((row) => [row.appl_id, toAwardRow(row).project_key]));
}

function nameProject(
  { input, value: id }: Reading<ProjectId>,
  numbersByApplId: ReadonlyMap<number, string>,
): NamedProject {
  const number = id.kind === 'appl_id' ? numbersByApplId.get(id.applId) : undefined;
  // Read like one that was typed, since the source writes some contract numbers with a space inside.
  const read = number === undefined ? id : parseProjectId(number);
  switch (read?.kind) {
    case 'grant':
      return { core: read.core, input, isOnRecord: true, key: read.core };
    case 'other':
      return { core: null, input, isOnRecord: true, key: read.projectNum };
    default:
      return {
        core: null,
        input,
        isOnRecord: number !== undefined,
        key: number ?? String(read?.applId),
      };
  }
}

/** What a caller could misread about one grant's page of links. */
function linkGuidance(core: string, offset: number, total: number): string | null {
  if (total === 0) {
    return `No PMIDs are linked to ${core}. A number RePORTER doesn't hold looks the same; check it with nihreporter_get_project.`;
  }
  const guidance: string[] = [];
  if (offset >= total) guidance.push(`Offset ${offset} is past the last of ${total} links.`);
  if (total > PUBLICATION_WINDOW) {
    guidance.push(
      `Only the newest ${integer.format(PUBLICATION_WINDOW)} of ${integer.format(total)} links can be reached. To check older articles, send their PMIDs in pmids.`,
    );
  }
  return guidance.length > 0 ? guidance.join(' ') : null;
}

async function readProjectLinks(
  { core, input, isOnRecord, key }: NamedProject,
  { limit, offset }: { limit: number; offset: number },
  call: CallBudget,
): Promise<ProjectLinks> {
  if (core === null) {
    return {
      input,
      core_project_num: null,
      total_links: null,
      reachable_links: null,
      pmids: [],
      next_offset: null,
      guidance: isOnRecord
        ? `RePORTER files article links by core project number, which only a grant has to itself, so none are listed for ${key}.`
        : `RePORTER holds no record for appl_id ${key}. Check the number, or find the project with nihreporter_search_projects.`,
    };
  }
  const { links, total } = await getReporterService().searchPublications(
    { criteria: { core_project_nums: [core] }, limit, offset },
    call,
  );
  const reachable = Math.min(total, PUBLICATION_WINDOW);
  const end = offset + links.length;
  return {
    input,
    core_project_num: core,
    total_links: total,
    reachable_links: reachable,
    pmids: links.map(({ pmid }) => pmid),
    next_offset: links.length > 0 && end < reachable ? end : null,
    guidance: linkGuidance(core, offset, total),
  };
}

/** Reads the articles of each distinct project in turn, up to {@link MAX_PROJECTS_READ} of them. */
async function followProjects(
  ids: readonly Reading<ProjectId>[],
  page: { limit: number; offset: number },
  call: CallBudget,
): Promise<{ deferred: string[]; notice: string | null; projects: ProjectLinks[] }> {
  const numbersByApplId = await readProjectNumbers(ids, call);
  const distinct = new Map<string, NamedProject>();
  const respelled: string[] = [];
  for (const id of ids) {
    const project = nameProject(id, numbersByApplId);
    const first = distinct.get(project.key);
    if (!first) distinct.set(project.key, project);
    else if (first.input !== project.input) {
      respelled.push(`"${project.input}" is the same project as "${first.input}"`);
    }
  }

  const inOrder = [...distinct.values()];
  const projects: ProjectLinks[] = [];
  for (const project of inOrder.slice(0, MAX_PROJECTS_READ)) {
    projects.push(await readProjectLinks(project, page, call));
  }
  return {
    projects,
    deferred: inOrder.slice(MAX_PROJECTS_READ).map(({ input }) => input),
    notice: respelled.length > 0 ? `Listed once, as first written: ${respelled.join(', ')}.` : null,
  };
}

/** The latest application of each linked grant, by appl_id. */
async function readLatestAwards(
  links: readonly PublicationLink[],
  call: CallBudget,
): Promise<ReadonlyMap<number, ProjectRow>> {
  const applIds = [...new Set(links.map(({ appl_id }) => appl_id))];
  const awards = new Map<number, ProjectRow>();
  for (let start = 0; start < applIds.length; start += MAX_PAGE_ROWS) {
    const { rows } = await getReporterService().searchProjects(
      {
        criteria: { appl_ids: applIds.slice(start, start + MAX_PAGE_ROWS) },
        fields: GRANT_FIELDS,
        limit: MAX_PAGE_ROWS,
      },
      call,
    );
    for (const row of rows) awards.set(row.appl_id, toProjectRow(row));
  }
  return awards;
}

/** Joins a link to its award. A grant whose award wasn't returned keeps its number. */
function toLinkedGrant(
  { appl_id, core_project_num }: PublicationLink,
  award: ProjectRow | undefined,
): LinkedGrant {
  return {
    core_project_num,
    latest_appl_id: appl_id,
    latest_fiscal_year: award?.fiscal_year ?? null,
    title: award?.title ?? null,
    contact_pi: award ? contactOf(award) : null,
    organization: award?.organization?.name ?? null,
    administering_ic: award?.administering_ic?.abbreviation ?? null,
  };
}

/** Finds the grants of each article. */
async function followArticles(
  pmids: readonly number[],
  call: CallBudget,
): Promise<{ articles: Article[]; complete: boolean; notice: string | null; unlinked: number[] }> {
  const { complete, links, total } = await readAllLinks(
    { pmids: [...pmids] },
    PUBLICATION_WINDOW,
    call,
  );
  const awards = await readLatestAwards(links, call);
  const linksByPmid = Map.groupBy(links, ({ pmid }) => pmid);
  const articles = pmids.map((pmid) => {
    const grants = (linksByPmid.get(pmid) ?? [])
      .map((link) => toLinkedGrant(link, awards.get(link.appl_id)))
      .sort((a, b) => (a.core_project_num < b.core_project_num ? -1 : 1));
    // An article whose links may be among the unread ones can't be called unlinked.
    return { pmid, linked: grants.length > 0 || (complete ? false : null), grants };
  });
  const unlinked = articles.filter(({ linked }) => linked === false).map(({ pmid }) => pmid);

  const notices: string[] = [];
  if (unlinked.length > 0) {
    notices.push(
      unlinked.length === 1
        ? `RePORTER links no grant to PMID ${unlinked[0]}. That isn't evidence that NIH didn't fund it.`
        : `RePORTER links no grant to ${unlinked.length} of these articles. That isn't evidence that NIH didn't fund them.`,
    );
  }
  if (!complete) {
    notices.push(
      `RePORTER counts ${integer.format(total)} links for these articles and ${integer.format(links.length)} could be read, so grants may be missing here. Send fewer PMIDs in a call.`,
    );
  }
  return {
    articles,
    complete,
    notice: notices.length > 0 ? notices.join(' ') : null,
    unlinked,
  };
}

function renderProjectLinks(project: ProjectLinks): string[] {
  return [
    `### ${inline(project.core_project_num ?? project.input)}`,
    '',
    `- **Asked for:** ${inline(project.input)} · **Core project number:** ${project.core_project_num === null ? 'none' : inline(project.core_project_num)}`,
    `- **Linked articles:** ${project.total_links ?? 'not looked up'} · **Reachable:** ${project.reachable_links ?? 'not looked up'}`,
    `- **PMIDs (${project.pmids.length} on this page):** ${project.pmids.length === 0 ? 'none' : project.pmids.join(', ')}`,
    `- **Next offset:** ${project.next_offset ?? 'none'}`,
    `- **Guidance:** ${project.guidance === null ? 'none' : inline(project.guidance)}`,
    '',
  ];
}

function renderGrant(grant: LinkedGrant): string {
  return `- **${inline(grant.core_project_num)}** (latest appl_id ${grant.latest_appl_id}, fiscal year ${grant.latest_fiscal_year ?? NOT_REPORTED}) · **Title:** ${inline(grant.title)} · **Contact PI:** ${inline(grant.contact_pi)} · **Organization:** ${inline(grant.organization)} · **Administering IC:** ${inline(grant.administering_ic)}`;
}

function renderArticle({ grants, linked, pmid }: Article): string[] {
  const answer = linked ? 'yes' : linked === null ? 'unknown' : 'no';
  return [
    `### PMID ${pmid}`,
    '',
    `**Linked to a grant:** ${answer}. **Grants listed:** ${grants.length === 0 ? 'none' : grants.length}.`,
    '',
    ...(grants.length > 0 ? [...grants.map(renderGrant), ''] : []),
  ];
}

export function buildGetPublicationLinksTool(gates: ToolGates) {
  return tool(NAME, {
    description:
      "Follow the links between NIH grants and PubMed articles. Give projects to list each grant's PMIDs, or pmids to list each article's grants with their title, contact investigator, organization, and institute. Articles are identified by PMID alone, with no titles or authors.",
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },

    input: z.object({
      projects: optionalList(z.string(), {
        max: 50,
        description: `Grants to list articles for. The first ${MAX_PROJECTS_READ} distinct ones are read and the rest come back in deferred. Send either this or pmids.`,
        itemDescription:
          'A core project number (R01CA240638), an award number (5R01CA240638-03), which stands for its whole grant, or an appl_id (10380906).',
      }),
      pmids: optionalList(z.string(), {
        max: 100,
        description: 'Articles to list grants for. Send either this or projects.',
        itemDescription: 'A PubMed id, such as 23287718, or the address of its PubMed page.',
      }),
      limit: limitInput.schema(gates),
      offset: z
        .number()
        .int()
        .min(0)
        .default(0)
        .describe(
          `Links to skip in every project listed, below ${PUBLICATION_WINDOW}. To continue one project, send it alone with its next_offset from here or from nihreporter_get_project. No effect with pmids.`,
        ),
    }),

    output: z.object({
      projects: z
        .array(projectLinksSchema)
        .describe('Each distinct project read, in the order given. Empty when pmids were sent.'),
      articles: z
        .array(articleSchema)
        .describe(
          'Each distinct article asked about, in the order given. Empty when projects were sent.',
        ),
      unlinked_pmids: z
        .array(z.number().int().describe('One PubMed id.'))
        .describe('The articles RePORTER links no grant to.'),
      deferred: z
        .array(z.string().describe('One project, as given.'))
        .describe('Projects this call did not read. Send them in another call.'),
      truncated: z
        .boolean()
        .describe(
          'True when a project has a next_offset, when projects were deferred, or when not every link of the articles could be read.',
        ),
    }),

    enrichment: {
      clamped: clampedSchema,
      notice: z
        .string()
        .optional()
        .describe('What to know before reading this answer, when there is something.'),
    },
    enrichmentTrailer: {
      clamped: { render: renderClamped },
      notice: { render: renderNotice },
    },

    errors: [
      {
        reason: 'one_direction_required',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'Both projects and pmids were given, or neither.',
        recovery:
          'Send projects or pmids, not both, and call nihreporter_get_publication_links again.',
      },
      {
        reason: 'invalid_identifier',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'A project cannot be read, or a PMID is not a number, as with a PMCID.',
        recovery:
          'Send numeric PMIDs, or project numbers like R01CA240638. Find projects with nihreporter_search_projects.',
      },
      {
        reason: 'offset_beyond_window',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'The offset is past the last link RePORTER can page to.',
        recovery: `RePORTER serves only the newest ${integer.format(PUBLICATION_WINDOW)} links of a grant. Lower the offset, or look up specific articles with the pmids input.`,
      },
      ...UPSTREAM_ERRORS,
    ],

    async handler({ limit: requested, offset, pmids, projects }, ctx) {
      const call = createCallBudget(ctx);
      const { clamped, value: limit } = limitInput.apply(requested, ctx, NAME);
      ctx.enrich({ clamped: clamped ? [clamped] : [] });

      /** Reads every input, or fails naming each one that can't be read. */
      const readEach = <T>(
        inputs: readonly string[],
        read: (input: string) => T | null,
        what: string,
      ): Reading<T>[] => {
        const unread: string[] = [];
        const readings = inputs.flatMap((input) => {
          const value = read(input);
          if (value !== null) return { input, value };
          unread.push(`"${input}"`);
          return [];
        });
        if (unread.length === 0) return readings;
        throw ctx.fail('invalid_identifier', `Can't be read as ${what}: ${unread.join(', ')}.`);
      };

      if (projects && !pmids) {
        const ids = readEach(projects, parseProjectId, 'a project number or an appl_id');
        if (offset >= PUBLICATION_WINDOW) {
          throw ctx.fail(
            'offset_beyond_window',
            `offset ${offset} is out of reach: RePORTER serves only the newest ${integer.format(PUBLICATION_WINDOW)} links of a grant.`,
          );
        }
        const found = await followProjects(ids, { limit, offset }, call);
        if (found.notice) ctx.enrich.notice(found.notice);
        return {
          projects: found.projects,
          articles: [],
          unlinked_pmids: [],
          deferred: found.deferred,
          truncated:
            found.deferred.length > 0 ||
            found.projects.some(({ next_offset }) => next_offset !== null),
        };
      }

      if (pmids && !projects) {
        const wanted = readEach(pmids, readPmid, 'a PubMed id').map(({ value }) => value);
        const found = await followArticles([...new Set(wanted)], call);
        if (found.notice) ctx.enrich.notice(found.notice);
        return {
          projects: [],
          articles: found.articles,
          unlinked_pmids: found.unlinked,
          deferred: [],
          truncated: !found.complete,
        };
      }

      throw ctx.fail(
        'one_direction_required',
        projects ? 'Both projects and pmids were given.' : 'Neither projects nor pmids was given.',
      );
    },

    format: ({ articles, deferred, projects, truncated, unlinked_pmids }) => [
      {
        type: 'text',
        text: [
          '## Grant and article links',
          '',
          `- **Projects read:** ${projects.length === 0 ? 'none' : projects.length}`,
          `- **Projects deferred:** ${deferred.length === 0 ? 'none' : deferred.map(inline).join(', ')}`,
          `- **Articles looked up:** ${articles.length === 0 ? 'none' : articles.length}`,
          `- **Unlinked PMIDs:** ${unlinked_pmids.length === 0 ? 'none' : unlinked_pmids.join(', ')}`,
          `- **Truncated:** ${yesNo(truncated)}`,
          '',
          ...projects.flatMap(renderProjectLinks),
          ...articles.flatMap(renderArticle),
        ].join('\n'),
      },
    ],
  });
}
