/**
 * @fileoverview The only code that touches the canvas. It keeps every cohort read onto a canvas as one set of
 * award-years keyed by `appl_id`, so slices that overlap can't count a row twice, and runs a caller's SQL
 * over them. Each framework error is raised again under its own reason and without its hint, which would
 * otherwise win over the recovery the tool declares.
 * @module services/funding/funding-store
 */

import { setImmediate as nextTurn } from 'node:timers/promises';
import type { Context } from '@cyanheads/mcp-ts-core';
import {
  type CanvasInstance,
  type DataCanvas,
  DENIED_TABLE_FUNCTIONS,
} from '@cyanheads/mcp-ts-core/canvas';
import { config } from '@cyanheads/mcp-ts-core/config';
import {
  databaseError,
  McpError,
  notFound,
  rateLimited,
  requestCancelled,
  serviceUnavailable,
  timeout,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';
import { appliedFiltersSchema } from '@/mcp-server/tools/input-notes.js';
import type { AppliedFilter } from '@/mcp-server/tools/project-filters.js';
import { getCanvas } from '@/services/canvas-accessor.js';
import type { CallBudget } from '@/services/reporter/call-budget.js';
import { reasonOf } from '@/services/reporter/reporter-service.js';
import { countedApplIds } from './aggregate-awards.js';
import {
  AWARD_YEAR_COLUMNS,
  AWARD_YEAR_IC_COLUMNS,
  type AwardRow,
  type AwardYear,
  COHORT_COLUMNS,
  COHORT_MEMBER_COLUMNS,
  type Column,
  type Funder,
  type RowOf,
} from './award-row.js';

/** The most award-years one canvas holds. It bounds what one caller can make the process keep in memory. */
export const MAX_STAGED_ROWS = 100_000;

/** The most rows the cohorts of one canvas hold between them. Cohorts over the same rows add none to the canvas, but each keeps its own list of them. */
export const MAX_COHORT_ROWS = 2 * MAX_STAGED_ROWS;

/** The most cohorts one canvas holds. A cohort that matched nothing adds no row, but every answer lists it with its filters. */
export const MAX_COHORTS = 100;

/** The most calls that wait for one canvas at a time. A waiting merge holds up to 5,000 rows. */
const MAX_IN_LINE = 10;

/**
 * The most characters one query result may hold, some six times what 10,000 whole award-years do. Neither the row
 * limit nor the engine's memory bounds a single value, and writing out a few hundred megabytes ends the process.
 */
const MAX_RESULT_CHARACTERS = 50_000_000;

/** What a number, a boolean, or a null counts for in {@link MAX_RESULT_CHARACTERS}. */
const SCALAR_CHARACTERS = 20;

/** What each text takes besides itself, which is most of a long list of short ones. */
const QUOTES_AND_COMMA = 3;

/** Rows handed to the engine before other work gets a turn: a large table takes about a second to write. */
const ROWS_PER_TURN = 500;

const COUNTED_COLUMN = {
  name: 'counted',
  type: 'BOOLEAN',
  nullable: false,
  description: 'Whether the row counts toward totals.',
} as const satisfies Column;

/** The tables and views a caller is told about. The two views leave out what must not be summed. */
const PUBLIC_TABLES = [
  {
    name: 'award_years',
    description:
      'One row per award-year that counts, from every cohort on the canvas together. Subprojects whose parent award is on this canvas are left out, so a plain SUM(award_amount) counts each dollar once.',
    columns: AWARD_YEAR_COLUMNS,
  },
  {
    name: 'award_year_ics',
    description:
      'What each institute or center paid toward those award-years, one row per award-year and funder. Money that RePORTER attributes to no funder has no row here, so SUM(amount) can fall well short of SUM(award_amount). Join to award_years on appl_id.',
    columns: AWARD_YEAR_IC_COLUMNS,
  },
  {
    name: 'cohorts',
    description: 'One row per cohort, which is one set of filters read onto this canvas.',
    columns: COHORT_COLUMNS,
  },
  {
    name: 'cohort_members',
    description:
      "Which rows each cohort read, uncounted subprojects included. Joining to award_years on appl_id totals one cohort, except that a subproject drops out once another cohort brings in its parent. nihreporter_analyze_funding gives each cohort's exact totals.",
    columns: COHORT_MEMBER_COLUMNS,
  },
] as const satisfies readonly { columns: readonly Column[]; description: string; name: string }[];

/** One set of filters and how much of it has been read. */
export interface Cohort {
  cohort_id: string;
  complete: boolean;
  filters: AppliedFilter[];
  matched_rows: number;
  read_rows: number;
}

/** A cohort whose rows are about to be staged. */
export interface IncomingCohort extends Pick<Cohort, 'cohort_id' | 'filters' | 'matched_rows'> {
  /** The staged rows that the new ones follow, or null when they start at the first row of the set. */
  resumedFrom: { lastApplId: number; rowsRead: number } | null;
}

/** How far a staged cohort has been read. */
export interface CohortPosition {
  complete: boolean;
  /** The last row staged, or null when the cohort has to be read from the start. */
  lastApplId: number | null;
  matchedRows: number;
  rowsRead: number;
}

/** Everything on one canvas. */
export interface StagedData {
  /** In the order they were added. */
  cohorts: ReadonlyMap<string, Cohort>;
  /** The `appl_id` of every row each cohort read, ascending. */
  members: ReadonlyMap<string, readonly number[]>;
  /** By `appl_id`, uncounted subprojects included. */
  rows: ReadonlyMap<number, AwardRow>;
  tables: { name: string; row_count: number }[];
}

export interface StagedTable {
  columns: { description: string; name: string; type: string }[];
  description: string;
  name: string;
  row_count: number;
}

export interface QueryOutcome {
  /** The keys of each row in projection order. A repeated name carries a suffix, as in `amount:1`. */
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
  /** Cohorts still being read, over which a sum is partial. */
  unfinished: Cohort[];
}

const EMPTY: StagedData = { cohorts: new Map(), members: new Map(), rows: new Map(), tables: [] };

/** `canvas_not_found`, as the canvas tools declare it. */
export function canvasNotFound(cause?: unknown): McpError {
  return notFound(
    'This canvas has expired or never existed.',
    { reason: 'canvas_not_found' },
    { cause },
  );
}

/** Lets the event loop in between batches, so that a cancellation can arrive while a table is written. */
async function* unhurried<T>(rows: Iterable<T>): AsyncGenerator<T> {
  let given = 0;
  for (const row of rows) {
    yield row;
    given += 1;
    if (given % ROWS_PER_TURN === 0) await nextTurn();
  }
}

/** Waits in `line` to be called. A caller that gives up first leaves the line, so no turn is spent on it. */
function takeTurn(line: (() => void)[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const giveUp = () => {
      line.splice(line.indexOf(start), 1);
      reject(signal.reason);
    };
    const start = () => {
      signal.removeEventListener('abort', giveUp);
      resolve();
    };
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', giveUp, { once: true });
    line.push(start);
  });
}

function countTables(data: Omit<StagedData, 'tables'>, counted: ReadonlySet<number>) {
  let funders = 0;
  for (const applId of counted) funders += data.rows.get(applId)?.funders.length ?? 0;
  let members = 0;
  for (const ids of data.members.values()) members += ids.length;
  const rowCounts = {
    award_years: counted.size,
    award_year_ics: funders,
    cohorts: data.cohorts.size,
    cohort_members: members,
  };
  return PUBLIC_TABLES.map(({ name }) => ({ name, row_count: rowCounts[name] }));
}

/**
 * Adds a cohort's rows to what a canvas holds, the newer copy of a row winning. Rows that no cohort holds any
 * longer are dropped. Returns null when the rows continue a read that the canvas has since moved on from,
 * because another call read the cohort again in between.
 */
function mergeCohort(
  held: StagedData,
  { cohort_id, filters, matched_rows, resumedFrom }: IncomingCohort,
  incoming: readonly AwardRow[],
): Omit<StagedData, 'tables'> | null {
  const stored = held.members.get(cohort_id) ?? [];
  const start = resumedFrom?.rowsRead ?? 0;
  const isSameSet =
    held.cohorts.get(cohort_id)?.matched_rows === matched_rows &&
    stored.length >= start &&
    (resumedFrom === null || stored[start - 1] === resumedFrom.lastApplId) &&
    incoming.every(({ appl_id }, index) => (stored[start + index] ?? appl_id) === appl_id) &&
    // A write that failed partway can leave members whose rows are gone.
    stored.every((applId) => held.rows.has(applId));
  if (!isSameSet && start > 0) return null;

  const reached = start + incoming.length;
  const read =
    isSameSet && stored.length > reached
      ? stored
      : [...stored.slice(0, start), ...incoming.map(({ appl_id }) => appl_id)];
  const members = new Map(held.members).set(cohort_id, read);
  const cohorts = new Map(held.cohorts).set(cohort_id, {
    cohort_id,
    filters,
    matched_rows,
    read_rows: read.length,
    complete: read.length === matched_rows,
  });

  const merged = new Map(held.rows);
  for (const row of incoming) merged.set(row.appl_id, row);
  const kept = new Set([...members.values()].flat());
  const rows = new Map(
    [...merged].filter(([applId]) => kept.has(applId)).sort(([a], [b]) => a - b),
  );
  return { cohorts, members, rows };
}

/** DuckDB keys the nth repeat of a column name as `name:n`. */
function rowKeys(columns: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return columns.map((name) => {
    const repeat = seen.get(name) ?? 0;
    seen.set(name, repeat + 1);
    return repeat === 0 ? name : `${name}:${repeat}`;
  });
}

/**
 * The part of an engine message that helps fix the SQL, on one line. Nothing here can install an extension or
 * read a file. The engine also draws an arrow under a copy of the faulty line, of which the line number stays.
 *
 * It is taken apart line by line. The message quotes names from the SQL whole, and a pattern that looks for blanks
 * before a line break takes time by the square of their number.
 */
function engineText(message: string): string {
  const advice = message.indexOf('Please try installing');
  const lines = message
    .slice(0, advice < 0 ? undefined : advice)
    .replace(/^Canvas query failed(?: to prepare)?: /, '')
    .split('\n');
  const excerpt = lines.findIndex((line, index) => index > 0 && /^LINE \d+:/.test(line));
  const said = lines
    .slice(0, excerpt < 0 ? undefined : excerpt)
    .filter((line) => {
      const [, offered] = /^Did you mean "([^"]+)"/.exec(line) ?? [];
      return !(offered && DENIED_TABLE_FUNCTIONS.has(offered.toLowerCase()));
    })
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');
  const [, lineNumber = '1'] = /^LINE (\d+):/.exec(lines[excerpt] ?? '') ?? [];
  return lineNumber === '1' ? said : `${said} (line ${lineNumber})`;
}

/** What is left of `characters` once `value` is written out. It stops early below zero. */
function afterWriting(value: unknown, characters: number): number {
  if (typeof value === 'string') return characters - value.length - QUOTES_AND_COMMA;
  if (value === null || typeof value !== 'object') return characters - SCALAR_CHARACTERS;
  let left = characters;
  if (Array.isArray(value)) {
    for (const item of value) {
      left = afterWriting(item, left);
      if (left < 0) break;
    }
    return left;
  }
  for (const [key, item] of Object.entries(value)) {
    left = afterWriting(item, left - key.length);
    if (left < 0) break;
  }
  return left;
}

/** Refusals whose own message says what to change, such as the function it names. */
const REFUSED_BY_NAME: ReadonlySet<unknown> = new Set([
  'denied_function',
  'denied_function_in_plan',
  'multi_statement',
  'plan_operator_not_allowed',
  'system_catalog_access',
]);

/** Restates a failed query in this server's words. Undefined when the fault isn't in the SQL. */
function sqlFailure(error: McpError, sql: string): McpError | undefined {
  const { binderMessage, reason, tableName } = error.data ?? {};
  const refused = (message: string, as: unknown = reason) =>
    validationError(message, { reason: as }, { cause: error });

  if (REFUSED_BY_NAME.has(reason)) return refused(error.message);
  switch (reason) {
    case 'missing_table':
      return notFound(
        `No staged table is named "${tableName}".`,
        { reason, table: tableName },
        { cause: error, literals: [String(tableName)] },
      );
    case 'invalid_sql':
      return refused(`The SQL can't run. ${engineText(String(binderMessage ?? error.message))}`);
    case 'sql_execution_error':
      return refused(`The SQL failed as it ran. ${engineText(error.message)}`);
    case 'non_select_statement':
      return refused(
        `The SQL isn't one SELECT that can be parsed.${
          /\bPIVOT\b/i.test(sql)
            ? ' A PIVOT has to list its values, as in ON column IN (value, ...).'
            : ''
        }`,
      );
    case 'sql_read_only':
      return refused('The SQL names a file or writes something. Only the staged tables are here.');
    default:
      // The engine's own text is about its memory settings and scratch files.
      return /^Out of Memory Error\b/.test(error.message)
        ? refused(
            'The query needs more memory than a canvas has. Filter or aggregate before joining, and return fewer columns.',
            'sql_execution_error',
          )
        : undefined;
  }
}

/** Award-years staged for SQL, one canvas at a time. */
export class FundingStore {
  readonly #canvas: DataCanvas;
  /** Who waits for each canvas in use. An entry exists only while somebody holds that canvas. */
  readonly #lines = new Map<string, (() => void)[]>();

  constructor(canvas: DataCanvas) {
    this.#canvas = canvas;
  }

  /** @throws {McpError} `canvas_not_found`, for another tenant's canvas too. */
  open(canvasId: string, ctx: Context): Promise<CanvasInstance> {
    return this.#attempt({ ctx, signal: ctx.signal }, 'deadline_exceeded', () =>
      this.#canvas.acquire(canvasId, ctx, { signal: ctx.signal }),
    );
  }

  /**
   * Starts an empty canvas.
   *
   * @throws {McpError} `canvas_capacity_exhausted`, or `canvas_unavailable` when the engine can't start, which
   *   is so wherever its native binary is missing.
   */
  async create(ctx: Context): Promise<CanvasInstance> {
    try {
      return await this.#canvas.acquire(undefined, ctx, { signal: ctx.signal });
    } catch (error) {
      if (ctx.signal.aborted) throw requestCancelled('The caller cancelled this request.');
      if (reasonOf(error) === 'canvas_capacity_exhausted') {
        throw rateLimited(
          'This server has as many live canvases as it can hold.',
          { reason: 'canvas_capacity_exhausted' },
          { cause: error },
        );
      }
      ctx.log.warning('The canvas engine did not start, so nothing can be staged', {
        error: error instanceof McpError ? error.message : 'unclassified',
      });
      throw serviceUnavailable(
        'The canvas engine did not start.',
        { reason: 'canvas_unavailable' },
        { cause: error },
      );
    }
  }

  /** Whether the engine starts, asked without taking up a canvas. */
  canStart(): Promise<boolean> {
    return this.#canvas.healthCheck();
  }

  /** Where a cohort's read stopped, or null when the canvas doesn't hold it. */
  position(
    canvas: CanvasInstance,
    cohortId: string,
    call: CallBudget,
  ): Promise<CohortPosition | null> {
    return this.#exclusively(canvas, call, 'deadline_exceeded', async () => {
      if (!(await this.#isStaged(canvas, call.signal))) return null;
      // The id is hex digits this server computed, the only value that goes into the SQL.
      const { rows } = await canvas.query(
        `SELECT c.matched_rows, c.complete, count(m.appl_id)::INTEGER AS members, count(a.appl_id)::INTEGER AS present, max(m.appl_id) AS last_appl_id FROM cohorts c LEFT JOIN cohort_members m USING (cohort_id) LEFT JOIN award_years_all a ON a.appl_id = m.appl_id WHERE c.cohort_id = '${cohortId}' GROUP BY c.matched_rows, c.complete`,
        { signal: call.signal },
      );
      const row = rows[0] as
        | {
            complete: boolean;
            last_appl_id: number | null;
            matched_rows: number;
            members: number;
            present: number;
          }
        | undefined;
      if (!row) return null;
      // Counted from the rows themselves: a write that failed partway leaves the record behind them.
      const isWhole = row.members === row.present;
      return {
        complete: row.complete,
        lastApplId: isWhole ? row.last_appl_id : null,
        matchedRows: row.matched_rows,
        rowsRead: isWhole ? row.members : 0,
      };
    });
  }

  /** Reads everything on a canvas. */
  load(canvas: CanvasInstance, call: CallBudget): Promise<StagedData> {
    return this.#exclusively(canvas, call, 'deadline_exceeded', () =>
      this.#read(canvas, call.signal),
    );
  }

  /**
   * Adds rows to a cohort and returns what the canvas then holds. Merging the same rows twice changes nothing.
   * `cohorts` is written last, so a failure partway leaves the cohort unfinished and the next merge repairs it.
   *
   * The call's deadline ends only its wait for the canvas. A write that has begun goes on past it and stops for
   * nothing but a cancellation: the pages in hand are what the call spent its time on.
   *
   * @param rows - In `appl_id` order, with no gap after `cohort.resumedFrom`.
   * @throws {McpError} `canvas_full` before anything is written, `canvas_busy`, `deadline_exceeded` in line, or
   *   `canvas_not_found`.
   */
  merge(
    canvas: CanvasInstance,
    cohort: IncomingCohort,
    rows: readonly AwardRow[],
    call: CallBudget,
  ): Promise<StagedData> {
    const { signal } = call.ctx;
    const work = async () => {
      const held = await this.#read(canvas, signal);
      const merged = mergeCohort(held, cohort, rows);
      if (!merged) return held;
      if (merged.cohorts.size > MAX_COHORTS) {
        throw validationError(
          `This canvas already holds ${held.cohorts.size} cohorts, the most it can.`,
          { reason: 'canvas_full', staged_rows: held.rows.size, limit: MAX_COHORTS },
        );
      }
      if (merged.rows.size > MAX_STAGED_ROWS) {
        throw validationError(
          `Staging this cohort would bring the canvas to ${merged.rows.size} rows, and it holds at most ${MAX_STAGED_ROWS}.`,
          { reason: 'canvas_full', staged_rows: held.rows.size, limit: MAX_STAGED_ROWS },
        );
      }
      const cohortRows = merged.members.values().reduce((sum, ids) => sum + ids.length, 0);
      if (cohortRows > MAX_COHORT_ROWS) {
        throw validationError(
          `Staging this cohort would bring the cohorts on this canvas to ${cohortRows} rows between them, and they can hold at most ${MAX_COHORT_ROWS}.`,
          { reason: 'canvas_full', staged_rows: held.rows.size, limit: MAX_COHORT_ROWS },
        );
      }
      const counted = countedApplIds([...merged.rows.values()]);
      await this.#write(canvas, held, merged, cohort.cohort_id, counted, signal);
      return { ...merged, tables: countTables(merged, counted) };
    };
    return this.#exclusively(canvas, call, 'deadline_exceeded', work, signal);
  }

  /** Lists the tables a caller can query. */
  describe(
    canvasId: string,
    call: CallBudget,
  ): Promise<{
    canvasId: string;
    cohorts: Cohort[];
    expiresAt: string;
    tables: StagedTable[];
    uncountedSubprojects: number;
  }> {
    return this.#attempt(call, 'query_timeout', async () => {
      const canvas = await this.#canvas.acquire(canvasId, call.ctx, { signal: call.signal });
      return this.#exclusively(canvas, call, 'query_timeout', async () => {
        const staged = new Map(
          (await canvas.describe({ signal: call.signal })).map((table) => [table.name, table]),
        );
        const rowCount = (name: string) => staged.get(name)?.rowCount ?? 0;
        return {
          canvasId: canvas.canvasId,
          cohorts: staged.has('cohorts') ? await this.#readCohorts(canvas, call.signal) : [],
          tables: PUBLIC_TABLES.filter(({ name }) => staged.has(name)).map(
            ({ columns, description, name }) => ({
              name,
              description,
              row_count: rowCount(name),
              columns: columns.map((column) => ({
                name: column.name,
                type: column.type,
                description: column.description,
              })),
            }),
          ),
          uncountedSubprojects: rowCount('award_years_all') - rowCount('award_years'),
          expiresAt: canvas.expiresAt,
        };
      });
    });
  }

  /**
   * Runs one read-only SELECT a caller wrote. It takes no lock: a statement reads one version of each table,
   * and a slow one would hold up every merge.
   *
   * @throws {McpError} `canvas_not_found`, `query_timeout`, or the reason the SQL was refused or failed.
   */
  query(canvasId: string, sql: string, rowLimit: number, call: CallBudget): Promise<QueryOutcome> {
    return this.#attempt(call, 'query_timeout', async () => {
      const { signal } = call;
      const canvas = await this.#canvas.acquire(canvasId, call.ctx, { signal });
      // Read first, so that a cohort which finishes meanwhile is still called partial, never the reverse.
      const unfinished = (await this.#isStaged(canvas, signal))
        ? (await this.#readCohorts(canvas, signal)).filter(({ complete }) => !complete)
        : [];
      let result: Awaited<ReturnType<CanvasInstance['query']>>;
      try {
        result = await canvas.query(sql, { denySystemCatalogs: true, rowLimit, signal });
      } catch (error) {
        throw (error instanceof McpError && sqlFailure(error, sql)) || error;
      }
      if (afterWriting(result.rows, MAX_RESULT_CHARACTERS) < 0) {
        throw validationError(
          `The result is too large to send: it holds more than ${MAX_RESULT_CHARACTERS / 1_000_000} million characters. Select fewer columns or rows, or aggregate.`,
          { reason: 'sql_execution_error' },
        );
      }
      const columns = rowKeys(result.columns);
      const [first] = result.rows;
      // A row is an object, so a column whose key is taken, or can't be one, would be gone without a word.
      if (
        new Set(columns).size < columns.length ||
        (first && !columns.every((key) => Object.hasOwn(first, key)))
      ) {
        throw validationError(
          'Some columns of this result would overwrite each other. Give each one a name of its own with AS.',
          { reason: 'invalid_sql' },
        );
      }
      return { columns, rows: result.rows, truncated: result.truncated === true, unfinished };
    });
  }

  /** Deletes a canvas with everything on it, which frees its place. False when it is already gone. */
  drop(canvasId: string, ctx: Context): Promise<boolean> {
    return this.#canvas.drop(canvasId, ctx);
  }

  /**
   * Runs `work` once every earlier caller of the same canvas is done with it. `call` bounds the wait, and
   * `workSignal` what comes after.
   *
   * @throws {McpError} `canvas_busy` when the line is full.
   */
  async #exclusively<T>(
    { canvasId }: CanvasInstance,
    call: Pick<CallBudget, 'ctx' | 'signal'>,
    onTimeout: 'deadline_exceeded' | 'query_timeout',
    work: () => Promise<T>,
    workSignal = call.signal,
  ): Promise<T> {
    const line = this.#lines.get(canvasId);
    if (!line) {
      this.#lines.set(canvasId, []);
    } else if (line.length < MAX_IN_LINE) {
      await this.#attempt(call, onTimeout, () => takeTurn(line, call.signal));
    } else {
      throw rateLimited(`${MAX_IN_LINE} calls are already waiting for this canvas.`, {
        reason: 'canvas_busy',
      });
    }
    try {
      return await this.#attempt({ ctx: call.ctx, signal: workSignal }, onTimeout, work);
    } finally {
      const next = this.#lines.get(canvasId)?.shift();
      if (next) next();
      else this.#lines.delete(canvasId);
    }
  }

  /** Runs `work` and gives each failure the reason and wording the tools declare. */
  async #attempt<T>(
    { ctx, signal }: Pick<CallBudget, 'ctx' | 'signal'>,
    onTimeout: 'deadline_exceeded' | 'query_timeout',
    work: () => Promise<T>,
  ): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (ctx.signal.aborted) throw requestCancelled('The caller cancelled this request.');
      if (signal.aborted) {
        throw timeout(
          onTimeout === 'query_timeout'
            ? 'The query was still running when this call ran out of time.'
            : 'This call ran out of time while it waited for the canvas.',
          { reason: onTimeout },
          { cause: error },
        );
      }
      const reason = reasonOf(error);
      if (reason === 'canvas_not_found') throw canvasNotFound(error);
      // An error with a reason was worded above. Any other is an engine fault, whose text is for the logs.
      if (reason !== undefined) throw error;
      throw databaseError(
        'The canvas engine failed. Repeat the call: rows already read come from the cache.',
        undefined,
        { cause: error },
      );
    }
  }

  /** `cohorts` is the last table written, so without it nothing else counts as staged. */
  async #isStaged(canvas: CanvasInstance, signal: AbortSignal): Promise<boolean> {
    return (await canvas.describe({ tableName: 'cohorts', signal })).length > 0;
  }

  /**
   * Reads a whole table, a page at a time since a query returns no more. `orderBy` has to tell every row
   * apart from the others, or a page edge can repeat one row and lose its neighbor.
   */
  async #readTable<Columns extends readonly Column[]>(
    canvas: CanvasInstance,
    table: string,
    columns: Columns,
    orderBy: string,
    signal: AbortSignal,
  ): Promise<RowOf<Columns>[]> {
    const pageRows = config.canvas.defaultRowLimit;
    const selected = columns.map(({ name }) => name).join(', ');
    const all: RowOf<Columns>[] = [];
    for (let offset = 0; ; offset += pageRows) {
      const { rows } = await canvas.query(
        `SELECT ${selected} FROM ${table} ORDER BY ${orderBy} LIMIT ${pageRows} OFFSET ${offset}`,
        { rowLimit: pageRows, signal },
      );
      for (const row of rows) all.push(row as RowOf<Columns>);
      if (rows.length < pageRows) return all;
    }
  }

  /** In the order they were added, which is the order they were written in. */
  async #readCohorts(canvas: CanvasInstance, signal: AbortSignal): Promise<Cohort[]> {
    const rows = await this.#readTable(canvas, 'cohorts', COHORT_COLUMNS, 'rowid', signal);
    return rows.map((row) => ({
      ...row,
      filters: appliedFiltersSchema.parse(JSON.parse(row.filters)),
    }));
  }

  async #read(canvas: CanvasInstance, signal: AbortSignal): Promise<StagedData> {
    if (!(await this.#isStaged(canvas, signal))) return EMPTY;
    const cohorts = await this.#readCohorts(canvas, signal);
    const memberRows = await this.#readTable(
      canvas,
      'cohort_members',
      COHORT_MEMBER_COLUMNS,
      'cohort_id, appl_id',
      signal,
    );
    const funderRows = await this.#readTable(
      canvas,
      'award_year_ics_all',
      AWARD_YEAR_IC_COLUMNS,
      'appl_id, funding_ic, funding_ic_code, amount',
      signal,
    );
    const awardYears = await this.#readTable(
      canvas,
      'award_years_all',
      AWARD_YEAR_COLUMNS,
      'appl_id',
      signal,
    );

    const members = new Map(cohorts.map(({ cohort_id }) => [cohort_id, [] as number[]]));
    for (const { appl_id, cohort_id } of memberRows) members.get(cohort_id)?.push(appl_id);
    const funders = new Map<number, Funder[]>();
    for (const { amount, appl_id, funding_ic, funding_ic_code } of funderRows) {
      const funder = { ic: funding_ic, ic_code: funding_ic_code, amount };
      const others = funders.get(appl_id);
      if (others) others.push(funder);
      else funders.set(appl_id, [funder]);
    }
    const data = {
      cohorts: new Map(cohorts.map((cohort) => [cohort.cohort_id, cohort])),
      members,
      rows: new Map(
        awardYears.map((row: AwardYear): [number, AwardRow] => [
          row.appl_id,
          Object.assign(row, { funders: funders.get(row.appl_id) ?? [] }),
        ]),
      ),
    };
    return { ...data, tables: countTables(data, countedApplIds([...data.rows.values()])) };
  }

  async #write(
    canvas: CanvasInstance,
    held: StagedData,
    { cohorts, members, rows }: Omit<StagedData, 'tables'>,
    cohortId: string,
    counted: ReadonlySet<number>,
    signal: AbortSignal,
  ): Promise<void> {
    const register = (
      table: string,
      columns: readonly Column[],
      tableRows: Iterable<Record<string, unknown>>,
    ) => canvas.registerTable(table, unhurried(tableRows), { schema: [...columns], signal });
    const registerCohorts = (records: Iterable<Cohort>) =>
      register(
        'cohorts',
        COHORT_COLUMNS,
        Array.from(records, (record) => ({ ...record, filters: JSON.stringify(record.filters) })),
      );

    const isFirst = held.cohorts.size === 0;
    // Its rows are visible to SQL before its record is written. If the write stops in between, this is what
    // tells a caller that sums over the canvas are partial.
    if (!isFirst && held.cohorts.get(cohortId)?.complete !== false) {
      await registerCohorts(
        Array.from(cohorts.values(), (cohort) =>
          cohort.cohort_id === cohortId ? { ...cohort, read_rows: 0, complete: false } : cohort,
        ),
      );
    }

    await register(
      'award_years_all',
      [...AWARD_YEAR_COLUMNS, COUNTED_COLUMN],
      rows
        .values()
        .map(({ funders: _funders, ...row }) => ({ ...row, counted: counted.has(row.appl_id) })),
    );
    await register(
      'award_year_ics_all',
      [...AWARD_YEAR_IC_COLUMNS, COUNTED_COLUMN],
      rows.values().flatMap(({ appl_id, funders }) =>
        funders.map(({ amount, ic, ic_code }) => ({
          appl_id,
          funding_ic: ic,
          funding_ic_code: ic_code,
          amount,
          counted: counted.has(appl_id),
        })),
      ),
    );
    if (isFirst) {
      // A view goes on working when the table under it is replaced, so once is enough.
      for (const [view, columns] of [
        ['award_years', AWARD_YEAR_COLUMNS],
        ['award_year_ics', AWARD_YEAR_IC_COLUMNS],
      ] as const) {
        await canvas.registerView(
          view,
          `SELECT ${columns.map(({ name }) => name).join(', ')} FROM ${view}_all WHERE counted`,
          { signal },
        );
      }
    }
    await register(
      'cohort_members',
      COHORT_MEMBER_COLUMNS,
      members
        .entries()
        .flatMap(([cohort_id, ids]) => ids.map((appl_id) => ({ cohort_id, appl_id }))),
    );
    await registerCohorts(cohorts.values());
  }
}

const stores = new WeakMap<DataCanvas, FundingStore>();

/**
 * The store over the current canvas, or undefined when the deployment has none. One canvas service always
 * gets the same store, since the store holds the locks on its canvases.
 */
export function getFundingStore(): FundingStore | undefined {
  const canvas = getCanvas();
  if (!canvas) return;
  let store = stores.get(canvas);
  if (!store) {
    store = new FundingStore(canvas);
    stores.set(canvas, store);
  }
  return store;
}
