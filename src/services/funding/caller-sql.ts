/**
 * @fileoverview Runs the SQL a caller wrote, says in this server's words why it was refused or failed, and
 * checks that the result can be sent whole.
 * @module services/funding/caller-sql
 */

import { type CanvasInstance, DENIED_TABLE_FUNCTIONS } from '@cyanheads/mcp-ts-core/canvas';
import { McpError, notFound, validationError } from '@cyanheads/mcp-ts-core/errors';

/**
 * The most characters one query result may hold, some six times what 10,000 whole award-years do. It isn't a
 * budget for the caller: a reply holds each value twice, escapes can make a character six, and all of it has to
 * fit in one string.
 */
const MAX_RESULT_CHARACTERS = 50_000_000;

/** What a number, a boolean, or a null counts for in {@link MAX_RESULT_CHARACTERS}. */
const SCALAR_CHARACTERS = 20;

/** What each text takes besides itself, which is most of a long list of short ones. */
const QUOTES_AND_COMMA = 3;

export interface SqlResult {
  /** The keys of each row in projection order. A repeated name carries a suffix, as in `amount:1`. */
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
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
 * It is taken apart line by line, which keeps the cost in line with its length: it quotes names from the SQL whole.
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

/**
 * Runs one read-only SELECT a caller wrote.
 *
 * @throws {McpError} The reason the SQL was refused or failed, or the framework's own error when the fault
 *   isn't in the SQL.
 */
export async function runCallerSql(
  canvas: CanvasInstance,
  sql: string,
  rowLimit: number,
  signal: AbortSignal,
): Promise<SqlResult> {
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
  return { columns, rows: result.rows, truncated: result.truncated === true };
}
