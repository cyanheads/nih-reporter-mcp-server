/**
 * @fileoverview Reads the whole set of award-years behind a group of filters, over as many calls as it takes.
 * A set that one call can't finish is staged on a canvas, and the next call carries on from there.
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
import type { ProjectCriteria } from '@/services/reporter/types.js';
import { AWARD_ROW_FIELDS, type AwardRow, toAwardRow } from './award-row.js';
import type { Cohort, CohortPosition, FundingStore, StagedData } from './funding-store.js';

const PAGES_PER_CALL = 10;

/** The most rows one call reads, and so the most that can be totalled without a canvas. */
export const ROWS_PER_CALL = PAGES_PER_CALL * MAX_PAGE_ROWS;

/** What to do about `cohort_too_large` where no canvas can hold the parts of a split. */
export const SPLIT_WITHOUT_CANVAS = `This deployment can total at most ${integer.format(ROWS_PER_CALL)} rows at once. Narrow fiscal_years, agencies, or activity_codes until each nihreporter_analyze_funding call fits, and report each result separately.`;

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

/** What a finished cohort does without, by the reason the store gives. */
const WITHOUT_CANVAS: ReadonlyMap<unknown, string> = new Map([
  ['canvas_unavailable', "this deployment can't run a canvas"],
  ['canvas_capacity_exhausted', 'this server already has as many live canvases as it can hold'],
  ['canvas_not_found', 'the canvas expired during this call'],
  ['canvas_busy', 'other calls were already waiting for the canvas'],
  ['deadline_exceeded', 'the canvas stayed busy until this call ran out of time'],
]);

function tooLarge(matchedRows: number, reachable: number): McpError {
  return validationError(
    `${matchedRows} rows match these filters, and at most ${reachable} can be totalled as one set.`,
    {
      reason: 'cohort_too_large',
      matched_rows: matchedRows,
      reachable,
      ...(reachable < PROJECT_WINDOW && { recovery: { hint: SPLIT_WITHOUT_CANVAS } }),
    },
  );
}

/** Names a cohort by its criteria alone, so that the same filters always find it again. */
function cohortIdOf(criteria: ProjectCriteria): string {
  return createHash('sha256').update(canonicalJson(criteria)).digest('hex').slice(0, 12);
}

/** The first page, which the full read then takes from the cache. */
async function countRows(criteria: ProjectCriteria, call: CallBudget): Promise<number> {
  const { total } = await getReporterService().searchProjects(
    {
      criteria,
      fields: AWARD_ROW_FIELDS,
      limit: MAX_PAGE_ROWS,
      sort: { field: 'appl_id', order: 'asc' },
    },
    call,
  );
  return total;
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
 * Reads a cohort as far as one call can, staging it when it isn't finished, when the caller named a canvas, or
 * when `stages` says so. A cohort already complete on the caller's canvas is answered without a request.
 *
 * @throws {McpError} `cohort_too_large`, `canvas_full`, `canvas_not_found`, `canvas_capacity_exhausted` when the
 *   cohort can't finish without a canvas, or whatever the service throws for a page it can't do without.
 */
export async function readCohort(
  { canvas: given, criteria, filters, stages, store }: CohortRequest,
  call: CallBudget,
): Promise<CohortReading> {
  const cohortId = cohortIdOf(criteria);
  const settled = { restarted: false, stoppedBy: null, unstagedBecause: null };

  let position: CohortPosition | null = null;
  /** Set when the caller's canvas has expired since the call opened it. A cohort that fits one call goes on. */
  let expired: unknown = null;
  if (given && store) {
    try {
      position = await store.position(given, cohortId, call);
      if (position?.complete) {
        return { ...settled, ...fromCanvas(given, await store.load(given, call), cohortId) };
      }
    } catch (error) {
      if (reasonOf(error) !== 'canvas_not_found') throw error;
      position = null;
      expired = error;
    }
  }

  /** Set once this call has started a canvas, which nobody can reach if the call then fails. */
  let started: CanvasInstance | null = null;
  try {
    if (!given || expired) {
      const total = await countRows(criteria, call);
      if (total > PROJECT_WINDOW) {
        throw tooLarge(total, (await store?.canStart()) ? PROJECT_WINDOW : ROWS_PER_CALL);
      }
      if (total > ROWS_PER_CALL) {
        if (expired) throw expired;
        if (!store) throw tooLarge(total, ROWS_PER_CALL);
        started = await store.create(call.ctx).catch((error: unknown) => {
          throw reasonOf(error) === 'canvas_unavailable' ? tooLarge(total, ROWS_PER_CALL) : error;
        });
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
        fields: AWARD_ROW_FIELDS,
        maxPages: PAGES_PER_CALL,
        maxTotal: PROJECT_WINDOW,
        ...(resume && { resume }),
      },
      call,
    );
    if (read.total > PROJECT_WINDOW) throw tooLarge(read.total, PROJECT_WINDOW);

    const rows = read.rows.map(toAwardRow);
    const { restarted, stoppedBy } = read;
    const resumedFrom = resume && !restarted ? resume : null;
    /** Every row is in hand, so the totals don't depend on the canvas. */
    const isWhole = read.complete && resumedFrom === null;
    const unstaged = (unstagedBecause: string | null): CohortReading => ({
      ...settled,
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

    if (isWhole && !given && !started && !stages(rows.length)) return unstaged(null);
    if (!store) {
      if (isWhole) return unstaged(WITHOUT_CANVAS.get('canvas_unavailable') ?? null);
      throw stoppedBy ?? tooLarge(read.total, ROWS_PER_CALL);
    }

    let canvas = given ?? started;
    try {
      if (!canvas) {
        started = await store.create(call.ctx);
        canvas = started;
      }
      const data = await store.merge(
        canvas,
        { cohort_id: cohortId, filters, matched_rows: read.total, resumedFrom },
        rows,
        call,
      );
      return { ...settled, restarted, stoppedBy, ...fromCanvas(canvas, data, cohortId) };
    } catch (error) {
      const reason = WITHOUT_CANVAS.get(reasonOf(error));
      if (reason === undefined) throw error;
      if (isWhole) return unstaged(reason);
      if (canvas) throw error;
      // Without a canvas to hold the pages, what ended the read is what ends the call.
      if (stoppedBy) throw stoppedBy;
      throw reasonOf(error) === 'canvas_unavailable' ? tooLarge(read.total, ROWS_PER_CALL) : error;
    }
  } catch (error) {
    if (started) await store?.drop(started.canvasId, call.ctx);
    throw error;
  }
}
