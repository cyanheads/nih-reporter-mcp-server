/**
 * @fileoverview Runs the SQL a caller wrote, says in this server's words why it was refused or failed, and
 * checks that each selected column has a distinct key in the returned rows.
 * @module services/funding/caller-sql
 */

import {
  type CanvasInstance,
  DENIED_TABLE_FUNCTIONS,
  DUCKDB_ERROR_REASONS,
} from '@cyanheads/mcp-ts-core/canvas';
import { McpError, notFound, validationError } from '@cyanheads/mcp-ts-core/errors';

export interface SqlResult {
  /** The keys of each row in projection order. A repeated name carries a suffix, as in `amount:1`. */
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
}

/**
 * The part of an engine message that helps fix the SQL, on one line. Nothing here can install an extension or
 * read a file. The engine also draws an arrow under a copy of the faulty line, of which the line number stays.
 *
 * It is taken apart line by line, which keeps the cost in line with its length: it quotes names from the SQL whole.
 */
function engineText(message: string, binderMessage?: unknown): string {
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
  // The framework removes signatures and the source excerpt from the message it sends.
  const source = typeof binderMessage === 'string' ? binderMessage : message;
  const [, lineNumber = '1'] = /^LINE (\d+):/m.exec(source) ?? [];
  return lineNumber === '1' ? said : `${said} (line ${lineNumber})`;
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
  const { binderMessage, function: fn, reason, tableName } = error.data ?? {};
  const refused = (message: string) => validationError(message, { reason }, { cause: error });

  if (
    (reason === 'denied_function' && (fn === 'histogram' || fn === 'histogram_values')) ||
    (reason === 'sql_read_only' && /\bhistogram(?:_values)?\s*\(/i.test(sql))
  ) {
    return refused(
      'Use a staged table name directly, as in histogram(award_years, fiscal_year) or histogram_values(award_years, fiscal_year).',
    );
  }
  if (REFUSED_BY_NAME.has(reason)) return refused(error.message);
  switch (reason) {
    case 'missing_table':
      return notFound(
        `No staged table is named "${tableName}".`,
        { reason, table: tableName },
        { cause: error, literals: [String(tableName)] },
      );
    case 'invalid_sql':
      return refused(`The SQL can't run. ${engineText(error.message, binderMessage)}`);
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
    case DUCKDB_ERROR_REASONS.queryOutOfMemory: {
      const hint = 'Filter or aggregate before joining, and return fewer columns.';
      return validationError(
        `The query needs more memory than a canvas has. ${hint}`,
        { reason: 'sql_execution_error', recovery: { hint } },
        { cause: error },
      );
    }
    default:
      return undefined;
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
  const { columns } = result;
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
