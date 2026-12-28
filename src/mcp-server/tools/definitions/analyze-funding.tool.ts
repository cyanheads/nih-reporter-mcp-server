/**
 * @fileoverview The funding analysis: totals over every award-year that matches a group of filters, broken
 * down by what the caller asks for. Large sets take several calls and leave their rows on a canvas for SQL.
 * @module mcp-server/tools/definitions/analyze-funding
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import type { ToolGates } from '@/config/server-config.js';
import { resolveCodes } from '@/services/codes/code-resolver.js';
import {
  aggregateAwards,
  countedApplIds,
  DIMENSIONS,
  type FundingTotals,
} from '@/services/funding/aggregate-awards.js';
import type { AwardRow, AwardYear } from '@/services/funding/award-row.js';
import {
  type CohortReading,
  countSubprojects,
  readCohort,
  SPLIT_WITHOUT_CANVAS,
  type Staged,
} from '@/services/funding/cohort-reader.js';
import {
  type Cohort,
  canvasNotFound,
  getFundingStore,
  MAX_COHORT_ROWS,
  MAX_COHORTS,
  MAX_STAGED_ROWS,
} from '@/services/funding/funding-store.js';
import { createCallBudget } from '@/services/reporter/call-budget.js';
import { PROJECT_WINDOW } from '@/services/reporter/reporter-service.js';
import { type Clamped, countInput } from '../count-input.js';
import {
  awardRowSchema,
  type BreakdownOutput,
  breakdownSchema,
  fundingTotalsSchema,
  limitBreakdown,
  renderAwardRows,
  renderBreakdown,
  renderTotals,
} from '../funding-output.js';
import {
  appliedFiltersSchema,
  clampedSchema,
  codeResolutionSchema,
  emptyYearsNotice,
  leftOutNotice,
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
import { inline, integer, usd, yesNo } from '../markdown-text.js';
import { sharedOpportunities } from '../opportunity-numbers.js';
import { blankAsUnset, listWithDefault } from '../optional-input.js';
import { sharedNames } from '../organization-names.js';
import {
  appliedFilters,
  offFamilyProjectNums,
  type ProjectFilters,
  projectFilterShape,
  toCriteria,
  type UnmatchedValue,
  unmatchedValues,
  validateFilters,
} from '../project-filters.js';
import { UPSTREAM_ERRORS } from '../upstream-errors.js';

const NAME = 'nihreporter_analyze_funding';

const NEXT_STEP =
  'Call nihreporter_dataframe_describe with this canvas_id for tables and columns, then nihreporter_dataframe_query.';

export const cohortSchema = z
  .object({
    cohort_id: z
      .string()
      .describe('Id of the cohort, the same whenever the same filters are sent.'),
    filters: appliedFiltersSchema.describe(
      'Every filter in effect, with codes as sent to RePORTER and defaults filled in. include_subprojects is set by the tool: true with text or spending_categories, which can match a subproject alone, and false otherwise, so that money stays with the institution that holds the parent award.',
    ),
    matched_rows: z
      .number()
      .int()
      .describe(
        'Rows RePORTER matches to the filters. Subprojects are among them, counted or not, only when filters has include_subprojects true.',
      ),
    read_rows: z.number().int().describe('How many of those rows have been read so far.'),
    complete: z.boolean().describe('True once every matched row has been read.'),
  })
  .describe('One set of filters and how much of it has been read.') satisfies z.ZodType<Cohort>;

/** An id as code, so that a copied one carries no escapes. Ids hold no backtick. */
function code(id: string): string {
  return `\`${id}\``;
}

export function renderCohort({
  cohort_id,
  complete,
  filters,
  matched_rows,
  read_rows,
}: Cohort): string[] {
  return [
    `**Cohort:** ${code(cohort_id)}. **Rows read:** ${read_rows} of ${matched_rows} matched. **Complete:** ${yesNo(complete)}.`,
    '',
    renderAppliedFilters(filters),
    '',
  ];
}

const stagedSchema = z.object({
  canvas_id: z
    .string()
    .describe('Canvas the rows are on. Send it back to continue this cohort or to add another.'),
  expires_at: z
    .string()
    .describe('When the canvas expires unless it is used again, as an ISO 8601 timestamp.'),
  tables: z
    .array(
      z
        .object({
          name: z.string().describe('Table name.'),
          row_count: z.number().int().describe('Rows in the table.'),
        })
        .describe('One table.'),
    )
    .describe('Tables on the canvas.'),
  cohorts: z
    .array(cohortSchema)
    .describe('Every cohort on the canvas, in the order they were added.'),
  rows: z
    .number()
    .int()
    .describe(
      'Distinct rows across all cohorts, subprojects that do not count included. A split covers the whole set when this equals the matched_rows of that set and nothing else is on the canvas.',
    ),
  combined_totals: fundingTotalsSchema
    .nullable()
    .describe(
      'Figures over all cohorts together, each row counted once. Null while any cohort is unfinished or only one is staged.',
    ),
  combined_breakdowns: z
    .array(breakdownSchema)
    .describe('Breakdowns over all cohorts together. Empty when combined_totals is null.'),
  next_step: z.string().describe('How to query the rows.'),
});

/** The errors that only a canvas can raise. They name the dataframe tools, which exist only beside one. */
const CANVAS_ERRORS = [
  {
    reason: 'canvas_busy',
    code: JsonRpcErrorCode.RateLimited,
    when: 'Too many calls are already waiting for the canvas.',
    retryable: true,
    recovery:
      'Wait a few seconds, then repeat the same call. Send the calls for one canvas one at a time.',
    thrownBy: 'service',
  },
  {
    reason: 'canvas_full',
    code: JsonRpcErrorCode.ValidationError,
    severity: 'notice',
    when: `Staging the cohort would bring the canvas past ${integer.format(MAX_STAGED_ROWS)} rows or ${MAX_COHORTS} cohorts, or its cohorts past ${integer.format(MAX_COHORT_ROWS)} rows between them.`,
    recovery:
      'Start a new canvas by omitting canvas_id, or narrow the cohort. Staged rows stay available to nihreporter_dataframe_query.',
    thrownBy: 'service',
  },
  {
    reason: 'canvas_not_found',
    code: JsonRpcErrorCode.NotFound,
    severity: 'notice',
    when: 'The canvas expired or never existed.',
    recovery:
      'Call nihreporter_analyze_funding without canvas_id to start again; rows read in the last hour come from cache.',
    thrownBy: 'service',
  },
] as const;

/** The federal fiscal year under way: it starts on October 1 of the calendar year before. */
function currentFiscalYear(): number {
  const now = new Date();
  return now.getUTCFullYear() + (now.getUTCMonth() >= 9 ? 1 : 0);
}

/** Says how much of a total pays for several years. Nothing when RePORTER flags no such award, or none either way. */
function multiyearNotice({
  multiyear_award_amount: amount,
  multiyear_award_years: count,
}: FundingTotals): string[] {
  if (!count) return [];
  const share = amount === null ? '' : `, with ${usd(amount)} of the total,`;
  const subject =
    count === 1
      ? `1 award-year${share} is a multi-year award`
      : `${integer.format(count)} award-years${share} are multi-year awards`;
  return [
    `${subject}: one amount pays for the whole budget period and is booked in one fiscal year.`,
    // Without an amount there is no part to set apart.
    ...(amount === null
      ? []
      : ["Each group's part is in multiyear_award_amount. Set it apart before comparing years."]),
  ];
}

/** A breakdown holds `group_limit` groups, which can be fewer than there are names. */
const SEE_ALL_ORGANIZATIONS =
  'group_by "organization" lists them all. Follow next_offset with group_offset to see the rest.';

const SEE_ALL_OPPORTUNITIES =
  'group_by "opportunity_number" lists them all. Follow next_offset with group_offset to see the rest.';

/** What the notices about a finished cohort go by. */
interface TotalsFacts {
  /** The rows that count, one for each award-year in the totals. */
  countedRows: readonly AwardRow[];
  filters: ProjectFilters;
  /** Whether subprojects that match were read, to count where their parent award isn't in the set. */
  readsSubprojects: boolean;
  rows: readonly AwardRow[];
  /** How many subprojects a cohort of investigators leaves out, or null when that isn't known. */
  subprojectsLeftOut: number | null;
  totals: FundingTotals;
  unmatched: UnmatchedValue[];
}

/** What a reader could get wrong about the totals of a finished cohort. */
function totalsNotices({
  countedRows,
  filters,
  readsSubprojects,
  rows,
  subprojectsLeftOut,
  totals,
  unmatched,
}: TotalsFacts): string[] {
  const { pi_profile_ids: profileIds = [] } = filters;
  const notices: string[] = [];
  if (rows.length === 0) {
    notices.push(
      'No award-years matched. Drop the narrowest filter and call nihreporter_analyze_funding again.',
    );
  }
  const years = new Set(rows.map(({ fiscal_year }) => fiscal_year));
  notices.push(
    ...unmatchedNotice(unmatched, { includesSubprojects: readsSubprojects }),
    ...sharedNamesNotice(
      sharedNames(
        filters,
        countedRows.map(({ org_name }) => org_name),
      ),
      { isWholeSet: true, seeAll: SEE_ALL_ORGANIZATIONS },
    ),
    ...sharedOpportunitiesNotice(
      sharedOpportunities(
        filters,
        countedRows.map(({ opportunity_number }) => opportunity_number),
      ),
      { isWholeSet: true, seeAll: SEE_ALL_OPPORTUNITIES },
    ),
    ...offFamilyProjectNumsNotice(offFamilyProjectNums(filters, countedRows), { isWholeSet: true }),
    ...possessiveNotice(filters),
    ...textSyntaxNotice(filters),
    ...emptyYearsNotice(filters, [...years]),
  );
  const now = currentFiscalYear();
  for (const year of [...years].filter((year) => year >= now).sort((a, b) => a - b)) {
    notices.push(`FY${year} is still being awarded, so it isn't comparable with earlier years.`);
  }
  const { award_years_without_amount: withoutAmount, subprojects_counted: standIns } = totals;
  if (withoutAmount > 0) {
    notices.push(
      withoutAmount === 1
        ? '1 award-year carries no published amount and is not in the total.'
        : `${withoutAmount} award-years carry no published amount and are not in the total.`,
    );
  }
  notices.push(...multiyearNotice(totals));
  if (standIns > 0) {
    notices.push(
      standIns === 1
        ? "1 subproject matched where its parent award didn't, and is counted in its place."
        : `${standIns} subprojects matched where their parent award didn't, and are counted in place of their parents.`,
      "NIH's amounts for a center's subprojects can add up to more than the center's own award.",
    );
    if (profileIds.length > 0) {
      notices.push(
        'nihreporter_get_pi_portfolio leaves subprojects out, so its totals can be lower.',
      );
    }
  }
  notices.push(...leftOutNotice(subprojectsLeftOut, profileIds));
  if (filters.agency_role === 'funding') {
    notices.push('Totals are whole awards. For what each IC paid, read the funding_ic breakdown.');
  }
  return notices;
}

/** What happened to this call on the way to its answer. */
function readingNotices(
  { cohort, restarted, stoppedBy, unstagedBecause }: CohortReading,
  clamped: readonly Clamped[],
): string[] {
  const notices: string[] = [];
  if (restarted) {
    notices.push(
      'NIH changed this set of awards since the last call, so it was read again from the start.',
    );
  }
  if (stoppedBy) {
    const { retryAfter } = stoppedBy.data ?? {};
    const wait =
      typeof retryAfter === 'number' ? ` Wait ${retryAfter} seconds before the next call.` : '';
    notices.push(`The read stopped after ${cohort.read_rows} rows: ${stoppedBy.message}${wait}`);
  }
  if (unstagedBecause) {
    notices.push(
      `The rows weren't staged, because ${unstagedBecause}. The totals are complete, but there is nothing to query or to add another cohort to.`,
    );
  }
  for (const { applied, input, requested } of clamped) {
    notices.push(`${input} ${requested} is above the most allowed and was served as ${applied}.`);
  }
  return notices;
}

function withoutFunders({ funders: _funders, ...awardYear }: AwardRow): AwardYear {
  return awardYear;
}

/** Guidance with the canvas id as code. A stand-in without punctuation takes its place while the rest is escaped. */
function renderGuidance(guidance: string | null, canvasId: string | undefined): string {
  if (guidance === null) return 'none, since every row has been read';
  if (canvasId === undefined) return inline(guidance);
  return inline(guidance.replace(canvasId, 'CANVASID')).replace('CANVASID', code(canvasId));
}

interface Lists {
  award_years: readonly unknown[];
  breakdowns: readonly BreakdownOutput[];
  staged: { combined_breakdowns: readonly BreakdownOutput[] } | null;
  totals: FundingTotals | null;
}

/** The lists of an answer that a limit cut short. Award-years left out whole, as `fact_limit` 0 asks, aren't one. */
function cutLists({ award_years, breakdowns, staged, totals }: Lists) {
  const names: string[] = [];
  if (award_years.length > 0 && award_years.length < (totals?.award_years ?? 0)) {
    names.push('award-years');
  }
  // All breakdowns with another page share the same offset and limit.
  let next: number | null = null;
  for (const [lists, suffix] of [
    [breakdowns, ''],
    [staged?.combined_breakdowns ?? [], ' over all cohorts'],
  ] as const) {
    for (const { dimension, next_offset } of lists) {
      if (next_offset === null) continue;
      names.push(`by ${dimension}${suffix}`);
      next = next_offset;
    }
  }
  return { names, next };
}

function renderStaged(staged: z.infer<typeof stagedSchema> | null): string[] {
  if (!staged) return ['Nothing was staged.'];
  return [
    `**Canvas:** ${code(staged.canvas_id)}, which expires at ${inline(staged.expires_at)} unless it is used again.`,
    '',
    `**Rows:** ${staged.rows}`,
    '',
    ...(staged.tables.length > 0
      ? [
          '**Tables:**',
          ...staged.tables.map((table) => `- ${code(table.name)}: ${table.row_count} rows`),
        ]
      : ['**Tables:** none']),
    '',
    ...(staged.cohorts.length > 0
      ? staged.cohorts.flatMap(renderCohort)
      : ['**Cohorts:** none', '']),
    ...(staged.combined_totals
      ? ['**Totals of all cohorts together:**', '', ...renderTotals(staged.combined_totals)]
      : ['**Totals of all cohorts together:** none', '']),
    ...(staged.combined_breakdowns.length > 0
      ? staged.combined_breakdowns.flatMap(renderBreakdown)
      : ['**Breakdowns of all cohorts together:** none', '']),
    `**Next step:** ${inline(staged.next_step)}`,
  ];
}

export function buildAnalyzeFundingTool(gates: ToolGates) {
  const { canvasEnabled } = gates;
  const groupLimitInput = countInput({
    name: 'group_limit',
    default: 25,
    cap: 500,
    description: 'Groups to list in each breakdown. Totals always cover every group.',
  });
  const factLimitInput = countInput({
    name: 'fact_limit',
    default: 10,
    min: 0,
    cap: 500,
    description: canvasEnabled
      ? 'Award-years to return with the totals, lowest appl_id first. When more rows than this are read they are staged for SQL, so 0 always stages them.'
      : 'Award-years to return with the totals, lowest appl_id first.',
  });
  const canvasInput = {
    canvas_id: blankAsUnset(CanvasIdSchema.optional()).describe(
      'Canvas from an earlier answer of this tool. Send it with the same filters to continue a cohort, or with other filters to add a cohort beside it. Leave it out to start a new one.',
    ),
  };

  return tool(NAME, {
    description: canvasEnabled
      ? "Total NIH funding for a set of awards or a group of investigators, broken down by year, institute, organization, and more. Each dollar is counted once: a subproject counts only when its parent award isn't in the set. A large set can take several calls: repeat with the same filters and the returned canvas_id until complete is true. A set with more rows than fact_limit is also staged for SQL."
      : `Total NIH funding for a set of awards or a group of investigators, broken down by year, institute, organization, and more. Each dollar is counted once: a subproject counts only when its parent award isn't in the set. One call totals up to ${integer.format(PROJECT_WINDOW)} rows. If a large set runs out of time, repeat the call: what was read is kept for an hour.`,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    inputAliases: { ics: 'agencies', institutes: 'agencies' },

    input: z.object({
      ...projectFilterShape,
      group_by: listWithDefault(z.enum(DIMENSIONS), {
        max: 3,
        defaults: ['fiscal_year'],
        description:
          'What to break the totals down by. Each entry is a breakdown of its own, not a cross-table. administering_ic gives the whole amount to the institute that runs the award, and funding_ic gives each institute what it paid. organization_type keeps universities, hospitals, and companies apart, with NIH laboratories, organizations outside the US, and many contracts, university contracts included, under a null key.',
        itemDescription: 'One dimension.',
      }),
      group_limit: groupLimitInput.schema(gates),
      group_offset: z
        .number()
        .int()
        .nonnegative()
        .default(0)
        .describe(
          'Groups to skip in every breakdown. Use next_offset from a breakdown with more groups. Fiscal years page backwards from the latest, ascending within each page.',
        ),
      fact_limit: factLimitInput.schema(gates),
      // The field is optional, so its type holds without it too.
      ...((canvasEnabled ? canvasInput : {}) as typeof canvasInput),
    }),

    output: z.object({
      cohort: cohortSchema.describe('The set of awards these filters name.'),
      totals: fundingTotalsSchema
        .nullable()
        .describe('Figures over the whole cohort, or null until every row of it has been read.'),
      breakdowns: z
        .array(breakdownSchema)
        .describe('One breakdown per group_by entry. Empty until the cohort is complete.'),
      award_years: z
        .array(awardRowSchema)
        .describe(
          'Counted award-years by appl_id, up to fact_limit. Empty until the cohort is complete.',
        ),
      staged: canvasEnabled
        ? stagedSchema
            .nullable()
            .describe('The canvas the rows were staged on, or null when they were not.')
        : z.null().describe('Always null: this deployment keeps no rows between calls.'),
      truncated: z
        .boolean()
        .describe(
          'True when a breakdown has more groups or award_years was cut at its limit. Leaving award_years out with fact_limit 0 does not count.',
        ),
      guidance: z.string().nullable().describe('What to call next, or null when nothing is left.'),
    }),

    enrichment: {
      code_resolution: codeResolutionSchema,
      unmatched_values: unmatchedValuesSchema,
      clamped: clampedSchema,
      notice: z.string().optional().describe('What to know before using these figures.'),
    },
    enrichmentTrailer: {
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
        when: 'No filter was given.',
        recovery:
          'Add fiscal_years, agencies, or another filter, then call nihreporter_analyze_funding again.',
        thrownBy: 'service',
      },
      {
        reason: 'unknown_code',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'RePORTER holds no row for a code in any year.',
        recovery:
          'Pick a suggested value if this error has one, or list valid ones with nihreporter_list_reference under the topic this error names. Study sections have no topic: copy study_section.code from a nihreporter_search_projects row.',
        thrownBy: 'service',
      },
      {
        reason: 'ambiguous_code',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'A secondary institute code was given.',
        recovery:
          'Send the parent abbreviation named in this error if the wider set is acceptable. To keep one code only, pick rows by administering_ic.code in nihreporter_search_projects. nihreporter_list_reference topic ics shows how codes map.',
        thrownBy: 'service',
      },
      {
        reason: 'too_many_unlisted_codes',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'More than five values need a check at RePORTER, study sections included.',
        recovery:
          'Send at most five unlisted codes per call. List known ones with nihreporter_list_reference.',
        thrownBy: 'service',
      },
      {
        reason: 'invalid_identifier',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: "A project_nums value isn't a grant or base contract number, or holds more than one.",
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
          'Put the grant you mean in its place, or every grant this error lists, and call nihreporter_analyze_funding again. nihreporter_get_project with the short number shows what each one is.',
        thrownBy: 'service',
      },
      {
        reason: 'conflicting_filters',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'active_only with fiscal_years, match_all_categories without categories, or agency_role "funding" without agencies.',
        recovery: canvasEnabled
          ? 'Drop the input named in this error, or add the one it needs. With active_only, drop fiscal_years to total every active award, or drop active_only and filter is_active on the staged award_years table with nihreporter_dataframe_query.'
          : 'Drop the input named in this error, or add the one it needs. With active_only, drop fiscal_years to total every active award.',
        thrownBy: 'service',
      },
      {
        reason: 'invalid_range',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'A minimum above its maximum, a from after its to, a date filter with neither, or a date field given twice.',
        recovery:
          'Correct the range named in this error and call nihreporter_analyze_funding again.',
        thrownBy: 'service',
      },
      {
        reason: 'invalid_text',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'text has no one reading, as with an open quote or an operator that joins nothing.',
        recovery:
          'Correct text as this error says and call nihreporter_analyze_funding again. nihreporter_list_reference topic text_search has the syntax.',
        thrownBy: 'service',
      },
      {
        reason: 'invalid_filter',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'An entry in org_names or opportunity_numbers holds no letter or digit, or an opportunity entry is ambiguous or contains unsupported characters.',
        recovery:
          'Send a name or opportunity number with letters or digits, such as "Mayo" or "PAR-21-035", and call nihreporter_analyze_funding again.',
        thrownBy: 'service',
      },
      {
        reason: 'cohort_too_large',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: `More than ${integer.format(PROJECT_WINDOW)} rows match.`,
        recovery: canvasEnabled
          ? 'Split it by fiscal_years, or by institute in agencies when a year is still too large or active_only is set, which excludes fiscal_years. Call nihreporter_analyze_funding once per slice with fact_limit 0 so that every slice is staged, starting without a canvas_id and passing the one it returns to each later call. The split is complete when staged.rows equals the matched_rows in this error.'
          : SPLIT_WITHOUT_CANVAS,
        thrownBy: 'service',
      },
      ...(canvasEnabled ? CANVAS_ERRORS : []),
      ...UPSTREAM_ERRORS,
    ],

    async handler(input, ctx) {
      const call = createCallBudget(ctx);
      const groups = groupLimitInput.apply(input.group_limit, ctx, NAME);
      const facts = factLimitInput.apply(input.fact_limit, ctx, NAME);
      const clamped = [...groups.clamped, ...facts.clamped];
      ctx.enrich({ code_resolution: [], unmatched_values: null, clamped });

      validateFilters(input);
      const store = canvasEnabled ? getFundingStore() : undefined;
      if (input.canvas_id !== undefined && !store) throw canvasNotFound();
      const canvas =
        input.canvas_id !== undefined && store ? await store.open(input.canvas_id, ctx) : null;

      const { codeResolution, filters } = await resolveCodes(input, call);
      ctx.enrich({ code_resolution: codeResolution });

      // A category or a phrase can sit on a center's subprojects alone. Every other filter but
      // pi_profile_ids finds the parent too, and reading parents only keeps the money with the institution
      // that holds the award. Subprojects of investigators whom no parent names are counted and left out.
      const readsSubprojects = Boolean(filters.text || filters.spending_categories?.length);
      const reading = await readCohort(
        {
          canvas,
          criteria: {
            ...toCriteria(filters),
            ...(!readsSubprojects && { exclude_subprojects: true }),
          },
          filters: [
            ...appliedFilters(filters),
            { filter: 'include_subprojects', values: [String(readsSubprojects)] },
          ],
          stages: (rows) => canvasEnabled && (facts.value === 0 || rows > facts.value),
          store,
        },
        call,
      );
      const { cohort, rows, staged } = reading;
      ctx.log.info('Funding cohort read', {
        cohort_id: cohort.cohort_id,
        matched_rows: cohort.matched_rows,
        read_rows: cohort.read_rows,
        staged: staged !== null,
      });

      const dimensions = [...new Set(input.group_by)];
      const aggregate = (set: readonly AwardRow[]) => {
        const { breakdowns, totals } = aggregateAwards(set, dimensions);
        return {
          totals,
          breakdowns: breakdowns.map((breakdown) =>
            limitBreakdown(breakdown, groups.value, input.group_offset),
          ),
        };
      };
      const own = rows && aggregate(rows);
      const isUnion = (canvasData: Staged) =>
        canvasData.cohorts.size > 1 &&
        canvasData.cohorts.values().every(({ complete }) => complete);
      const combined = staged && isUnion(staged) ? aggregate([...staged.rows.values()]) : null;

      const counted = rows && countedApplIds(rows);
      const countedRows = (rows ?? []).filter(({ appl_id }) => counted?.has(appl_id));
      const awardYears = countedRows.slice(0, facts.value).map(withoutFunders);

      const subprojectsLeftOut =
        rows && filters.pi_profile_ids?.length && !readsSubprojects
          ? await countSubprojects(toCriteria(filters), call)
          : 0;

      const notices = readingNotices(reading, clamped);
      const unmatched = unmatchedValues(filters, rows, reading.profileIds);
      ctx.enrich({ unmatched_values: unmatched });
      if (rows && own) {
        notices.push(
          ...totalsNotices({
            countedRows,
            filters,
            readsSubprojects,
            rows,
            subprojectsLeftOut,
            totals: own.totals,
            unmatched: unmatched ?? [],
          }),
        );
      } else {
        // Worth knowing before the rest of the set is read.
        notices.push(...possessiveNotice(filters), ...textSyntaxNotice(filters));
      }
      if (notices.length > 0) ctx.enrich.notice(notices.join(' '));

      const answer = {
        cohort,
        totals: own?.totals ?? null,
        breakdowns: own?.breakdowns ?? [],
        award_years: awardYears,
        staged: staged && {
          canvas_id: staged.canvasId,
          expires_at: staged.expiresAt,
          tables: staged.tables,
          cohorts: [...staged.cohorts.values()],
          rows: staged.rows.size,
          combined_totals: combined?.totals ?? null,
          combined_breakdowns: combined?.breakdowns ?? [],
          next_step: NEXT_STEP,
        },
      };
      const { names, next } = cutLists(answer);
      let guidance: string | null = null;
      if (staged && !cohort.complete) {
        guidance = `Read ${cohort.read_rows} of ${cohort.matched_rows} rows. Call nihreporter_analyze_funding again with the same filters and canvas_id ${staged.canvasId}. Totals appear once every row is read.`;
      } else if (next !== null) {
        guidance = `Call nihreporter_analyze_funding again with the same filters and group_by, using group_offset ${next}${staged ? ' and the returned canvas_id' : ''}.`;
      }
      return { ...answer, guidance, truncated: names.length > 0 };
    },

    format: ({ award_years, breakdowns, cohort, guidance, staged, totals, truncated }) => [
      {
        type: 'text',
        text: [
          '## Funding analysis',
          '',
          ...renderCohort(cohort),
          `**Guidance:** ${renderGuidance(guidance, staged?.canvas_id)}`,
          '',
          `**Truncated:** ${truncated ? `yes: ${cutLists({ award_years, breakdowns, staged, totals }).names.join(', ')}` : 'no'}`,
          '',
          '### Totals',
          '',
          ...(totals ? renderTotals(totals) : ['None until every row has been read.', '']),
          '### Breakdowns',
          '',
          ...(breakdowns.length > 0 ? breakdowns.flatMap(renderBreakdown) : ['None.', '']),
          `### Award-years (${totals ? `${award_years.length} of ${totals.award_years} listed` : 'none until every row has been read'})`,
          '',
          ...renderAwardRows(award_years),
          '### Staged rows',
          '',
          ...renderStaged(staged),
        ].join('\n'),
      },
    ],
  });
}
