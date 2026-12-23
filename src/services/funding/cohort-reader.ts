/**
 * @fileoverview Reads the whole set of award-years behind a group of filters. A read that runs out of time is
 * staged on a canvas, and the next call carries on from there.
 * @module services/funding/cohort-reader
 */

import { createHash } from 'node:crypto';
import type { CanvasInstance } from '@cyanheads/mcp-ts-core/canvas';
import { type McpError, validationError } from '@cyanheads/mcp-ts-core/errors';
import { integer } from '@/mcp-server/tools/markdown-text.js';
import type { AppliedFilter } from '@/mcp-server/tools/project-filters.js';
import type { CallBudget } from '@/services/reporter/call-budget.js';
import {
  getReporterService,
  MAX_PAGE_ROWS,
  PROJECT_WINDOW,
  reasonOf,
} from '@/services/reporter/reporter-service.js';
import { canonicalJson } from '@/services/reporter/response-cache.js';
import type { ProjectCriteria, UpstreamProject } from '@/services/reporter/types.js';
import { AWARD_ROW_FIELDS, type AwardRow, includeFields, toAwardRow } from './award-row.js';
import type { Cohort, CohortPosition, FundingStore, StagedData } from './funding-store.js';

/** What to do about `cohort_too_large` where no canvas can hold the parts of a split. */
export const SPLIT_WITHOUT_CANVAS = `This deployment can total at most ${integer.format(PROJECT_WINDOW)} rows at once. Narrow fiscal_years, agencies, or activity_codes until each nihreporter_analyze_funding call fits, and report each result separately.`;

/** They make a page a sixth larger, so only a cohort of investigators asks for them. */
const INVESTIGATOR_FIELDS = includeFields(['principal_investigators']);

/** The most time a finished cohort waits for the count of what it leaves out, the queue included. */
const SUBPROJECT_COUNT_MS = 8000;

export interface CohortRequest {
  /** The caller's canvas, or null when the call named none. */
  canvas: CanvasInstance | null;
  criteria: ProjectCriteria;
  filters: AppliedFilter[];
  /** Whether a finished cohort of this many rows is staged although the caller named no canvas. */
  stages: (rows: number) => boolean;
  /** Undefined when the deployment has no canvas. */
  store: FundingStore | undefined;
}

/** A canvas and what it holds once this call is done with it. */
export interface Staged extends StagedData {
  canvasId: string;
  expiresAt: string;
}

export interface CohortReading {
  cohort: Cohort;
  /**
   * Every investigator id the rows name. Null when the criteria have none to look for, and when this call didn't
   * read every row itself, since a canvas keeps no investigators.
   */
  profileIds: ReadonlySet<number> | null;
  /** The set had changed since the last call, so this one started again from the first row. */
  restarted: boolean;
  /** Every row of the cohort in `appl_id` order, or null until all of them have been read. */
  rows: AwardRow[] | null;
  staged: Staged | null;
  /** The failure that ended the read before its time. The rows read until then are staged. */
  stoppedBy: McpError | null;
  /** Why the rows of a finished cohort could not be staged although they should have been. */
  unstagedBecause: string | null;
}

const NO_ENGINE = "this deployment can't run a canvas";

/** What a finished cohort does without, by the reason the store gives. */
const WITHOUT_CANVAS: ReadonlyMap<unknown, string> = new Map([
  ['canvas_unavailable', NO_ENGINE],
  ['canvas_capacity_exhausted', 'this server already has as many live canvases as it can hold'],
  ['canvas_not_found', 'the canvas expired during this call'],
  ['canvas_busy', 'other calls were already waiting for the canvas'],
  ['deadline_exceeded', 'the canvas stayed busy until this call ran out of time'],
]);

/** Every investigator id that rows name. */
export function profileIdsOn(rows: readonly UpstreamProject[]): Set<number> {
  const people = rows.flatMap((row) => row.principal_investigators ?? []);
  return new Set(people.flatMap(({ profile_id }) => profile_id ?? []));
}

/** Names a cohort by its criteria alone, so that the same filters always find it again. */
function cohortIdOf(criteria: ProjectCriteria): string {
  return createHash('sha256').update(canonicalJson(criteria)).digest('hex').slice(0, 12);
}

function fromCanvas(
  canvas: CanvasInstance,
  data: StagedData,
  cohortId: string,
): Pick<CohortReading, 'cohort' | 'rows' | 'staged'> {
  const cohort = data.cohorts.get(cohortId);
  if (!cohort) throw new Error(`Canvas ${canvas.canvasId} lost cohort ${cohortId}.`);
  const read = new Set(data.members.get(cohortId));
  return {
    cohort,
    rows: cohort.complete
      ? [...data.rows.values()].filter(({ appl_id }) => read.has(appl_id))
      : null,
    staged: { ...data, canvasId: canvas.canvasId, expiresAt: canvas.expiresAt },
  };
}

/**
 * Reads a cohort until it is whole or the call's time is up, staging it when it isn't whole, when the caller
 * named a canvas, or when `stages` says so. A cohort already complete on the caller's canvas is answered
 * without a request.
 *
 * @throws {McpError} `cohort_too_large`, `canvas_full`, `canvas_not_found` or `canvas_busy` when a cohort that
 *   isn't whole can't be kept on the caller's canvas, or whatever the service throws for a page it can't do
 *   without.
 */
export async function readCohort(
  { canvas: given, criteria, filters, stages, store }: CohortRequest,
  call: CallBudget,
): Promise<CohortReading> {
  const cohortId = cohortIdOf(criteria);
  const settled = { profileIds: null, restarted: false, stoppedBy: null, unstagedBecause: null };

  let position: CohortPosition | null = null;
  if (given && store) {
    try {
      position = await store.position(given, cohortId, call);
      if (position?.complete) {
        return { ...settled, ...fromCanvas(given, await store.load(given, call), cohortId) };
      }
    } catch (error) {
      // It has expired since the call opened it. A cohort that is read whole can do without.
      if (reasonOf(error) !== 'canvas_not_found') throw error;
      position = null;
    }
  }

  const resume =
    position && position.lastApplId !== null
      ? {
          lastApplId: position.lastApplId,
          rowsRead: position.rowsRead,
          total: position.matchedRows,
        }
      : undefined;
  const read = await getReporterService().readAllProjects(
    {
      criteria,
      fields: criteria.pi_profile_ids
        ? [...AWARD_ROW_FIELDS, ...INVESTIGATOR_FIELDS]
        : AWARD_ROW_FIELDS,
      maxPages: PROJECT_WINDOW / MAX_PAGE_ROWS,
      maxTotal: PROJECT_WINDOW,
      ...(resume && { resume }),
    },
    call,
  );
  if (read.total > PROJECT_WINDOW) {
    throw validationError(
      `${read.total} rows match these filters, and at most ${PROJECT_WINDOW} can be totalled as one set.`,
      {
        reason: 'cohort_too_large',
        matched_rows: read.total,
        reachable: PROJECT_WINDOW,
        ...(!(await store?.canStart()) && { recovery: { hint: SPLIT_WITHOUT_CANVAS } }),
      },
    );
  }

  const rows = read.rows.map(toAwardRow);
  const { restarted, stoppedBy } = read;
  const resumedFrom = resume && !restarted ? resume : null;
  /** Every row is in hand, so the totals don't depend on the canvas. */
  const isWhole = read.complete && resumedFrom === null;
  const profileIds = criteria.pi_profile_ids && isWhole ? profileIdsOn(read.rows) : null;
  const unstaged = (unstagedBecause: string | null): CohortReading => ({
    ...settled,
    profileIds,
    restarted,
    cohort: {
      cohort_id: cohortId,
      filters,
      matched_rows: read.total,
      read_rows: rows.length,
      complete: true,
    },
    rows,
    staged: null,
    unstagedBecause,
  });

  if (isWhole && !given && !stages(rows.length)) return unstaged(null);
  if (!store) {
    if (stoppedBy) throw stoppedBy;
    return unstaged(NO_ENGINE);
  }

  /** Set once this call has started a canvas, which nobody can reach unless its id is returned. */
  let started: CanvasInstance | null = null;
  try {
    const canvas = given ?? (await store.create(call.ctx));
    if (!given) started = canvas;
    const data = await store.merge(
      canvas,
      { cohort_id: cohortId, filters, matched_rows: read.total, resumedFrom },
      rows,
      call,
    );
    return { ...settled, profileIds, restarted, stoppedBy, ...fromCanvas(canvas, data, cohortId) };
  } catch (error) {
    if (started) await store.drop(started.canvasId, call.ctx);
    const reason = WITHOUT_CANVAS.get(reasonOf(error));
    if (reason === undefined) throw error;
    if (isWhole) return unstaged(reason);
    // Without a canvas to hold the pages, what ended the read is what ends the call.
    throw given ? error : (stoppedBy ?? error);
  }
}

/**
 * Counts the subprojects that meet `criteria`, for a cohort that leaves them out. The totals beside it are
 * finished, so the count has a short time of its own, and a failure of any kind is an unknown count.
 *
 * @param criteria - Without `exclude_subprojects`.
 * @returns Null when the count can't be had.
 * @throws {McpError} Only when the caller has cancelled.
 */
export async function countSubprojects(
  criteria: ProjectCriteria,
  call: CallBudget,
): Promise<number | null> {
  const endsAt = Date.now() + Math.min(SUBPROJECT_COUNT_MS, call.remainingMs());
  const timeUp = new AbortController();
  const timer = setTimeout(() => timeUp.abort(), SUBPROJECT_COUNT_MS);
  try {
    const { total } = await getReporterService().searchProjects(
      { criteria: { ...criteria, sub_project_only: true }, fields: [], limit: 1 },
      {
        ctx: call.ctx,
        remainingMs: () => Math.max(0, endsAt - Date.now()),
        signal: AbortSignal.any([call.signal, timeUp.signal]),
      },
    );
    return total;
  } catch (error) {
    if (call.ctx.signal.aborted) throw error;
    return null;
  } finally {
    clearTimeout(timer);
  }
}
