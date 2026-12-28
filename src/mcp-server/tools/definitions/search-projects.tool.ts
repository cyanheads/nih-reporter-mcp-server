/**
 * @fileoverview The search tool: one page of award-years that meet a set of filters, with what a caller has
 * to know to read it, such as which values matched nothing and what was left out.
 * @module mcp-server/tools/definitions/search-projects
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { markdownLink } from '@cyanheads/mcp-ts-core/utils';
import type { ToolGates } from '@/config/server-config.js';
import { resolveCodes } from '@/services/codes/code-resolver.js';
import { toAwardRow } from '@/services/funding/award-row.js';
import { profileIdsOn } from '@/services/funding/cohort-reader.js';
import { createCallBudget } from '@/services/reporter/call-budget.js';
import { getReporterService, PROJECT_WINDOW } from '@/services/reporter/reporter-service.js';
import { countInput } from '../count-input.js';
import {
  appliedFiltersSchema,
  clampedSchema,
  codeResolutionSchema,
  emptyYearsNotice,
  offFamilyProjectNumsNotice,
  possessiveNotice,
  renderAppliedFilters,
  renderClamped,
  renderCodeResolution,
  renderNotice,
  renderUnmatchedValues,
  sharedNamesNotice,
  sharedOpportunitiesNotice,
  textSyntaxNotice,
  unmatchedNotice,
  unmatchedValuesSchema,
} from '../input-notes.js';
import { type InvestigatorName, nameNotes, parseInvestigatorName } from '../investigator-name.js';
import { integer, NOT_REPORTED } from '../markdown-text.js';
import { type SharedOpportunity, sharedOpportunities } from '../opportunity-numbers.js';
import { blankAsUnset, listWithDefault, optionalText } from '../optional-input.js';
import { type SharedName, sharedNames } from '../organization-names.js';
import {
  type AppliedFilter,
  appliedFilters,
  type OffFamilyProjectNums,
  offFamilyProjectNums,
  type ProjectFilters,
  projectFilterShape,
  toCriteria,
  type UnmatchedValue,
  unmatchedValues,
  validateFilters,
} from '../project-filters.js';
import {
  OPTIONAL_ROW_FIELD_NAMES,
  OPTIONAL_ROW_FIELDS,
  PROJECT_ROW_FIELDS,
  projectRowSchema,
  renderProjectRow,
  toProjectRow,
} from '../project-record.js';
import { UPSTREAM_ERRORS } from '../upstream-errors.js';

const NAME = 'nihreporter_search_projects';

const SORTS = [
  'relevance',
  'appl_id',
  'award_amount',
  'project_start',
  'award_notice',
  'fiscal_year',
] as const;

/** `relevance` isn't here: the source takes it as a criterion, not as a field to sort by. */
const SORT_FIELDS: Record<Exclude<(typeof SORTS)[number], 'relevance'>, string> = {
  appl_id: 'appl_id',
  award_amount: 'award_amount',
  project_start: 'project_start_date',
  award_notice: 'award_notice_date',
  fiscal_year: 'fiscal_year',
};

const SORT_ORDERS = ['asc', 'desc'] as const;

const limitInput = countInput({
  name: 'limit',
  default: 10,
  cap: 500,
  description: 'Rows to return.',
});

/** What the page can't say by itself. */
interface PageFacts {
  filters: ProjectFilters;
  /** Whether no row comes before or after this page. */
  holdsWholeSet: boolean;
  includesSubprojects: boolean;
  isStrict: boolean;
  name: InvestigatorName | undefined;
  /** Rows matched by substring on `project_nums` that sit outside the requested contract families. */
  offFamilyProjects: OffFamilyProjectNums | null;
  offset: number;
  rowCount: number;
  /** Values of org_names that several organizations on the page answer to. */
  shared: readonly SharedName[];
  /** Values of opportunity_numbers that match several numbers or only part of one. */
  sharedOpportunities: readonly SharedOpportunity[];
  total: number;
  unmatched: UnmatchedValue[];
  /** Fiscal year of each row, or null when the page isn't the whole set. */
  yearsHeld: number[] | null;
}

/** Why nothing matched, as far as the filters suggest it. The first that applies is the likeliest. */
function emptyResultAdvice({ filters, name }: PageFacts): string {
  if (filters.text) {
    return 'No award-years matched. Try text_operator "or", fewer words, or drop the narrowest filter. nihreporter_list_reference topic text_search has the syntax.';
  }
  if (name) {
    return 'No award-years matched that name. Try the last name alone, or nihreporter_get_pi_portfolio to list candidates.';
  }
  if (filters.org_names?.length) {
    return 'No award-years matched. RePORTER may file the organization under another name: search one distinctive word of it, such as the city or state, and read organization on the rows.';
  }
  return 'No award-years matched. Drop the narrowest filter and search again.';
}

function noticesFor(facts: PageFacts): string[] {
  const {
    filters,
    holdsWholeSet,
    includesSubprojects,
    isStrict,
    name,
    offFamilyProjects,
    offset,
    rowCount,
    shared,
    sharedOpportunities: matchedOpportunities,
    total,
    unmatched,
    yearsHeld,
  } = facts;
  const notices: string[] = [];
  if (total === 0) notices.push(emptyResultAdvice(facts));
  else if (offset >= total) notices.push(`Offset ${offset} is past the last of ${total} rows.`);

  if (name) notices.push(...nameNotes(name, { isCompared: false }));
  notices.push(
    ...unmatchedNotice(unmatched, { includesSubprojects }),
    ...sharedNamesNotice(shared, {
      isWholeSet: holdsWholeSet,
      seeAll: 'organization on the rows names them all.',
    }),
    ...sharedOpportunitiesNotice(matchedOpportunities, {
      isWholeSet: holdsWholeSet,
      seeAll: 'opportunity_number on the rows names them all.',
    }),
    ...offFamilyProjectNumsNotice(offFamilyProjects, { isWholeSet: holdsWholeSet }),
    ...possessiveNotice(filters),
    ...textSyntaxNotice(filters),
  );
  if (filters.spending_categories?.length && !includesSubprojects) {
    notices.push(
      "NIH puts spending categories on a center's subprojects, which are left out here. Set include_subprojects to see them.",
    );
  }
  if (yearsHeld) notices.push(...emptyYearsNotice(filters, yearsHeld));
  if (total > PROJECT_WINDOW) {
    notices.push(
      `Only the first ${integer.format(PROJECT_WINDOW)} of ${integer.format(total)} rows can be reached. Narrow by fiscal_years, agencies, or activity_codes; for totals use nihreporter_analyze_funding.`,
    );
  }
  if (includesSubprojects && rowCount > 0) {
    notices.push(
      "Subproject amounts are already inside their parent's amount. Don't add these rows up.",
    );
  }
  if (!holdsWholeSet && !isStrict) {
    notices.push(
      'Paging on in this sort can repeat some rows and miss others. Use sort "appl_id" to walk a full set.',
    );
  }
  return notices;
}

export function buildSearchProjectsTool(gates: ToolGates) {
  return tool(NAME, {
    description:
      'Search NIH RePORTER for funded award-years: one row per award per fiscal year, so a grant appears once for each year and again for each supplement. Filter by text, investigator, organization, agency, codes, amounts, or dates. Subprojects are left out unless requested. For totals use nihreporter_analyze_funding.',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },

    input: z.object({
      ...projectFilterShape,
      pi_name: optionalText(
        'Principal investigator as "Last, First", "First Last", a last name alone, or a last name with initials ("Doudna JA"). Titles, degrees, and suffixes such as Jr are left out. Matches parts of names, so other people can come back too.',
      ),
      include_subprojects: z
        .boolean()
        .default(false)
        .describe(
          'Also return the subprojects of multi-project centers. Set it with spending_categories, which NIH puts on the subprojects and not on the center.',
        ),
      include: listWithDefault(z.enum(OPTIONAL_ROW_FIELD_NAMES), {
        max: 3,
        defaults: [],
        description: 'Fields to add to each row. They are null unless named here.',
        itemDescription: 'One field.',
      }),
      sort: blankAsUnset(z.enum(SORTS).optional()).describe(
        'What the rows are ordered by. relevance needs text and is the default with it. Without text the default is appl_id, the only order that is certain to page through a set without repeats or gaps.',
      ),
      sort_order: blankAsUnset(z.enum(SORT_ORDERS).default('desc')).describe(
        'Direction of the sort. It has no effect on relevance, which puts the best match first.',
      ),
      limit: limitInput.schema(gates),
      offset: z
        .number()
        .int()
        .min(0)
        .default(0)
        .describe(
          `Rows to skip, below ${integer.format(PROJECT_WINDOW)}. Pass the next_offset of the previous page.`,
        ),
    }),
    inputAliases: { ics: 'agencies', institutes: 'agencies' },

    output: z.object({
      projects: z.array(projectRowSchema).describe('Award-years on this page.'),
      total: z.number().int().describe('Award-years that match, on all pages.'),
      reachable_total: z
        .number()
        .int()
        .describe(`How many of them paging can reach, at most ${integer.format(PROJECT_WINDOW)}.`),
      offset: z.number().int().describe('Rows skipped before this page.'),
      limit: z.number().int().describe('Most rows this page could hold.'),
      next_offset: z
        .number()
        .int()
        .nullable()
        .describe('Offset of the next page, or null when no more rows can be reached.'),
      sort: z.enum(SORTS).describe('What the rows are ordered by.'),
      sort_order: z.enum(SORT_ORDERS).describe('Direction of the sort.'),
      strict_order: z
        .boolean()
        .describe(
          'True when no two rows tie in this sort, so paging shows every row exactly once.',
        ),
      search_url: z
        .string()
        .nullable()
        .describe('The same search on the RePORTER site, or null when RePORTER gave no link.'),
      fields_not_requested: z
        .array(z.enum(OPTIONAL_ROW_FIELD_NAMES).describe('One optional field.'))
        .describe(
          'Optional row fields not named in include, so their values on every row are null rather than unreported by NIH. Empty when all three were requested.',
        ),
    }),

    enrichment: {
      applied_filters: appliedFiltersSchema,
      code_resolution: codeResolutionSchema,
      unmatched_values: unmatchedValuesSchema,
      clamped: clampedSchema,
      notice: z
        .string()
        .optional()
        .describe('What to know before reading or using this page, when there is something.'),
    },
    enrichmentTrailer: {
      applied_filters: { render: renderAppliedFilters },
      code_resolution: { render: renderCodeResolution },
      unmatched_values: { render: renderUnmatchedValues },
      clamped: { render: renderClamped },
      notice: { render: renderNotice },
    },

    errors: [
      {
        reason: 'no_filters',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'No filter was given, which would match every award.',
        recovery:
          'Add at least one filter such as text, agencies, or fiscal_years, then call nihreporter_search_projects again.',
        thrownBy: 'service',
      },
      {
        reason: 'unknown_code',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'RePORTER holds no award under a code in any year.',
        recovery:
          'Pick a suggested value if this error has one, or list valid ones with nihreporter_list_reference under the topic this error names. Study sections have no topic: copy study_section.code from a row of a broader search.',
        thrownBy: 'service',
      },
      {
        reason: 'ambiguous_code',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'An institute code is one of several under one institute, and RePORTER filters only by the whole.',
        recovery:
          'Send the parent abbreviation named in this error if the wider set is acceptable. To keep one code only, pick rows by administering_ic.code. nihreporter_list_reference topic ics shows how codes map.',
        thrownBy: 'service',
      },
      {
        reason: 'too_many_unlisted_codes',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'More than five values have to be looked up at RePORTER, study sections included.',
        recovery:
          'Send at most five unlisted codes per call. List known ones with nihreporter_list_reference.',
        thrownBy: 'service',
      },
      {
        reason: 'invalid_identifier',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'A value in project_nums is not a grant or base contract number, or holds more than one.',
        recovery:
          'Send grant numbers such as R01CA240638 or base contract numbers such as HHSN272201400008C or 75N93019C00051, one to an entry. For a full contract modification number or an appl_id use nihreporter_get_project.',
        thrownBy: 'service',
      },
      {
        reason: 'ambiguous_identifier',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'Several grants share a number in project_nums that has no activity code.',
        recovery:
          'Put the grant you mean in its place, or every grant this error lists, and call nihreporter_search_projects again. nihreporter_get_project with the short number shows what each one is.',
        thrownBy: 'service',
      },
      {
        reason: 'conflicting_filters',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'Two inputs cannot be combined, or one needs another that is missing.',
        recovery:
          'Drop the input named in this error, or add the one it needs, and call nihreporter_search_projects again. For projects not yet ended in a fiscal year, keep fiscal_years and set date_filters field project_end from today.',
      },
      {
        reason: 'invalid_range',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'A range is empty, open at both ends, or given twice.',
        recovery:
          'Correct the range named in this error and call nihreporter_search_projects again.',
        thrownBy: 'service',
      },
      {
        reason: 'invalid_text',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'text has no one reading, as with an open quote or an operator that joins nothing.',
        recovery:
          'Correct text as this error says and call nihreporter_search_projects again. nihreporter_list_reference topic text_search has the syntax.',
        thrownBy: 'service',
      },
      {
        reason: 'invalid_filter',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'An entry in org_names or opportunity_numbers holds no letter or digit, or an opportunity entry is ambiguous or contains unsupported characters.',
        recovery:
          'Send a name or opportunity number with letters or digits, such as "Mayo" or "PAR-21-035", and call nihreporter_search_projects again.',
        thrownBy: 'service',
      },
      {
        reason: 'invalid_name',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'pi_name holds no letter.',
        recovery:
          'Send a name such as "Last, First", or a last name alone, and call nihreporter_search_projects again.',
        thrownBy: 'service',
      },
      {
        reason: 'offset_beyond_window',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'The offset is past the last row RePORTER can page to.',
        recovery:
          'Narrow with fiscal_years, agencies, or activity_codes, or use nihreporter_analyze_funding for totals over the full set.',
      },
      ...UPSTREAM_ERRORS,
    ],

    async handler(
      {
        include,
        include_subprojects,
        limit: requested,
        offset,
        pi_name,
        sort: chosenSort,
        sort_order,
        ...given
      },
      ctx,
    ) {
      const call = createCallBudget(ctx);
      const { clamped, value: limit } = limitInput.apply(requested, ctx, NAME);

      validateFilters(given, pi_name !== undefined);
      const sort = chosenSort ?? (given.text ? 'relevance' : 'appl_id');
      if (sort === 'relevance' && !given.text) {
        throw ctx.fail('conflicting_filters', 'sort "relevance" needs text.');
      }
      if (offset >= PROJECT_WINDOW) {
        throw ctx.fail(
          'offset_beyond_window',
          `offset ${offset} is out of reach: RePORTER serves only the first ${integer.format(PROJECT_WINDOW)} rows of a search.`,
        );
      }
      const name = pi_name === undefined ? undefined : parseInvestigatorName(pi_name);

      const { codeResolution, filters } = await resolveCodes(given, call);
      const ownFilters: AppliedFilter[] = [
        ...(pi_name ? [{ filter: 'pi_name', values: [pi_name] }] : []),
        { filter: 'include_subprojects', values: [String(include_subprojects)] },
      ];
      ctx.enrich({
        applied_filters: [...appliedFilters(filters), ...ownFilters],
        code_resolution: codeResolution,
        unmatched_values: null,
        clamped,
      });

      const { rows, searchUrl, total } = await getReporterService().searchProjects(
        {
          criteria: {
            ...toCriteria(filters),
            exclude_subprojects: !include_subprojects,
            ...(name && { pi_names: name.criteria }),
            ...(sort === 'relevance' && { use_relevance: true }),
          },
          fields: [...PROJECT_ROW_FIELDS, ...include.flatMap((part) => OPTIONAL_ROW_FIELDS[part])],
          ...(sort !== 'relevance' && { sort: { field: SORT_FIELDS[sort], order: sort_order } }),
          limit,
          offset,
        },
        call,
      );

      const awardRows = rows.map(toAwardRow);
      const holdsWholeSet = offset === 0 && rows.length === total;
      const unmatched = holdsWholeSet
        ? unmatchedValues(filters, awardRows, profileIdsOn(rows))
        : unmatchedValues(filters, null);
      const notices = noticesFor({
        filters,
        holdsWholeSet,
        includesSubprojects: include_subprojects,
        isStrict: sort === 'appl_id',
        name,
        offFamilyProjects: offFamilyProjectNums(filters, awardRows),
        offset,
        rowCount: rows.length,
        shared: sharedNames(
          filters,
          awardRows.map(({ org_name }) => org_name),
        ),
        sharedOpportunities: sharedOpportunities(
          filters,
          awardRows.map(({ opportunity_number }) => opportunity_number),
        ),
        total,
        unmatched: unmatched ?? [],
        yearsHeld: holdsWholeSet ? rows.map((row) => row.fiscal_year) : null,
      });
      ctx.enrich({ unmatched_values: unmatched });
      if (notices.length > 0) ctx.enrich.notice(notices.join(' '));

      const reachable = Math.min(total, PROJECT_WINDOW);
      const end = offset + rows.length;
      const included = new Set(include);
      return {
        projects: rows.map(toProjectRow),
        total,
        reachable_total: reachable,
        offset,
        limit,
        next_offset: rows.length > 0 && end < reachable ? end : null,
        sort,
        sort_order: sort === 'relevance' ? 'desc' : sort_order,
        strict_order: sort === 'appl_id',
        search_url: searchUrl,
        fields_not_requested: OPTIONAL_ROW_FIELD_NAMES.filter((field) => !included.has(field)),
      };
    },

    format: ({
      fields_not_requested,
      limit,
      next_offset,
      offset,
      projects,
      reachable_total,
      search_url,
      sort,
      sort_order,
      strict_order,
      total,
    }) => [
      {
        type: 'text',
        text: [
          '## Award-years',
          '',
          `**Shown:** ${projects.length} of ${total}, of which ${reachable_total} can be reached. **Offset:** ${offset}. **Limit:** ${limit}. **Next offset:** ${next_offset ?? 'none'}.`,
          '',
          `**Sort:** ${sort}, ${sort_order}. **Strict order:** ${strict_order ? 'yes' : 'no'}. **On RePORTER:** ${search_url === null ? NOT_REPORTED : markdownLink('the same search', search_url)}`,
          '',
          `**Fields not requested:** ${fields_not_requested.length === 0 ? 'none' : fields_not_requested.join(', ')}`,
          '',
          ...(projects.length === 0
            ? ['No award-years on this page.']
            : projects.flatMap((row) => renderProjectRow(row, fields_not_requested))),
        ].join('\n'),
      },
    ],
  });
}
