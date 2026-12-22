/**
 * @fileoverview The SQL that isn't run or doesn't finish: each reason with a message that says what to change, and
 * none that tells a caller about the machine underneath.
 * @module tests/mcp-server/tools/definitions/dataframe-query-refusals.test
 */

import { CanvasInstance, type QueryResult } from '@cyanheads/mcp-ts-core/canvas';
import { databaseError, JsonRpcErrorCode, validationError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { getCanvas, setCanvas } from '@/services/canvas-accessor.js';
import { SECRET_PATH, startCanvas, useCanvas } from '../../../helpers/canvas.js';
import { buildFundingTools, failureOf, rowsOf } from '../../../helpers/funding-tools.js';
import { stageSmallCanvas } from '../../../helpers/staged-canvas.js';

useCanvas({ shared: true });
const { query: tool } = buildFundingTools();

let canvas_id: string;
beforeAll(async () => {
  canvas_id = await stageSmallCanvas();
});

const ONE_SELECT =
  'Send one read-only SELECT over the staged tables with nihreporter_dataframe_query.';
const FIX_SQL =
  'Fix the part of the SQL the message names. nihreporter_dataframe_describe lists columns and types.';
const FIX_EXPRESSION =
  'Fix the expression the message names, or filter out the rows that break it, then call nihreporter_dataframe_query again.';
const LIST_TABLES =
  'List the staged tables with nihreporter_dataframe_describe and use one of those names.';

/** What an error could give away: where files are, how the engine is set up, and what it can be told to load. */
const HOST_DETAIL =
  /mcp-canvas|duckdb_temp|\/private\/|\/var\/folders|\/Users\/|temp_directory|memory_limit|allowed_directories|enable_external_access|INSTALL |SET /;

const refusalOf = (sql: string) => failureOf(tool, { canvas_id, sql });

const ANY_SELECT = 'SELECT * FROM award_years';

/** Makes the engine answer {@link ANY_SELECT} this way. What the store itself asks goes through. */
function answerSelect(answer: () => Promise<QueryResult>): void {
  const { query } = CanvasInstance.prototype;
  vi.spyOn(CanvasInstance.prototype, 'query').mockImplementation(async function (
    this: CanvasInstance,
    ...args
  ) {
    return args[0] === ANY_SELECT ? answer() : query.apply(this, args);
  });
}

const failSelect = (error: Error) => answerSelect(() => Promise.reject(error));

describe('a statement that is no single SELECT over staged tables', () => {
  const NOT_ONE = /isn't one SELECT that can be parsed/;
  const FILE = /names a file or writes something/;
  const CATALOG = /system catalog/;

  it.each([
    { sql: "ATTACH ':memory:' AS other", reason: 'non_select_statement', says: NOT_ONE },
    { sql: "COPY award_years TO 'out.csv'", reason: 'non_select_statement', says: NOT_ONE },
    { sql: 'PRAGMA database_list', reason: 'non_select_statement', says: NOT_ONE },
    { sql: "SET memory_limit = '64GB'", reason: 'non_select_statement', says: NOT_ONE },
    { sql: 'LOAD httpfs', reason: 'non_select_statement', says: NOT_ONE },
    { sql: 'DROP TABLE cohorts', reason: 'non_select_statement', says: NOT_ONE },
    { sql: 'UPDATE cohorts SET complete = true', reason: 'non_select_statement', says: NOT_ONE },
    { sql: 'CREATE TABLE mine AS SELECT 1', reason: 'non_select_statement', says: NOT_ONE },
    { sql: 'SELEC 1', reason: 'non_select_statement', says: NOT_ONE },
    {
      sql: 'PIVOT award_years ON administering_ic USING SUM(award_amount)',
      reason: 'non_select_statement',
      says: /PIVOT has to list its values/,
    },
    { sql: 'SELECT 1 AS a; SELECT 2 AS b', reason: 'multi_statement', says: /exactly one/ },
    {
      sql: 'SELECT 1 AS a; DROP TABLE cohorts',
      reason: 'multi_statement',
      says: /exactly one/,
    },
    { sql: "SELECT * FROM '/etc/passwd'", reason: 'sql_read_only', says: FILE },
    { sql: "SELECT * FROM 'data.parquet'", reason: 'sql_read_only', says: FILE },
    { sql: "SELECT * FROM read_csv('/etc/passwd')", reason: 'denied_function', says: /read_csv/ },
    { sql: "SELECT read_text('/etc/passwd') AS t", reason: 'denied_function', says: /read_text/ },
    { sql: "SELECT * FROM glob('/etc/*')", reason: 'denied_function', says: /glob/ },
    {
      sql: "SELECT * FROM pragma_table_info('cohorts')",
      reason: 'denied_function',
      says: /pragma_table_info/,
    },
    {
      sql: "SELECT current_setting('temp_directory') AS s",
      reason: 'denied_function',
      says: /current_setting/,
    },
    {
      sql: "SELECT * FROM query_table('cohorts')",
      reason: 'denied_function',
      says: /query_table/,
    },
    {
      sql: 'SELECT * FROM award_years a, range(a.fiscal_year)',
      reason: 'plan_operator_not_allowed',
      says: /INOUT_FUNCTION/,
    },
    {
      sql: 'SELECT * FROM information_schema.tables',
      reason: 'system_catalog_access',
      says: CATALOG,
    },
    { sql: 'SELECT * FROM sqlite_master', reason: 'system_catalog_access', says: CATALOG },
    { sql: 'SELECT * FROM duckdb_settings()', reason: 'system_catalog_access', says: CATALOG },
    { sql: 'SELECT * FROM pg_catalog.pg_class', reason: 'system_catalog_access', says: CATALOG },
  ])('is refused as $reason: $sql', async ({ reason, says, sql }) => {
    const error = await refusalOf(sql);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason, recovery: { hint: ONE_SELECT } },
    });
    expect(error.message).toMatch(says);
    expect(error.text).toContain(error.message);
    expect(error.text).toContain(ONE_SELECT);
    // Advice about PIVOT is no help to a statement without one.
    expect(/PIVOT/.test(error.message)).toBe(sql.startsWith('PIVOT'));
    // A name the caller typed is no news to them.
    expect(error.text.replace('temp_directory', '')).not.toMatch(HOST_DETAIL);
  });

  it('leaves the canvas as it was', async () => {
    for (const sql of [
      'DROP VIEW award_years',
      'DELETE FROM cohorts',
      'DROP TABLE cohort_members',
    ]) {
      await refusalOf(sql);
    }
    expect(
      await rowsOf(
        canvas_id,
        'SELECT (SELECT COUNT(*) FROM award_years) AS counted, (SELECT COUNT(*) FROM cohorts) AS cohorts, (SELECT COUNT(*) FROM cohort_members) AS members',
      ),
    ).toEqual([{ cohorts: '1', counted: '6', members: '7' }]);
  });

  it('is refused by its plan where only the plan shows what it reads', async () => {
    // No SQL is known that gets this far: the parse finds the function first. The reason is declared, so it is
    // raised here the way the canvas would.
    failSelect(
      validationError('Canvas query plan references disallowed table function: read_csv.', {
        reason: 'denied_function_in_plan',
        recovery: { hint: 'A hint of the framework, which names no tool.' },
      }),
    );
    expect(await refusalOf(ANY_SELECT)).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'denied_function_in_plan', recovery: { hint: ONE_SELECT } },
      message: expect.stringMatching(/read_csv/),
    });
  });
});

describe('a SELECT that cannot run', () => {
  it('names a table that is not staged', async () => {
    const error = await refusalOf('SELECT * FROM awards');
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'missing_table', recovery: { hint: LIST_TABLES } },
    });
    expect(error.message).toContain('"awards"');
    expect(error.text).toContain(LIST_TABLES);
  });

  it.each([
    { name: 'a column', sql: 'SELECT amount FROM award_years', says: /"amount" not found/ },
    { name: 'a function', sql: 'SELECT totl(1) AS t', says: /totl does not exist/ },
    { name: 'the grammar', sql: 'SELECT 1 AS a FORM award_years', says: /syntax error/ },
    {
      name: 'an aggregate',
      sql: 'SELECT fiscal_year, SUM(award_amount) AS s FROM award_years',
      says: /fiscal_year.*GROUP BY/,
    },
  ])('has $name wrong, which the message names', async ({ says, sql }) => {
    const error = await refusalOf(sql);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_sql', recovery: { hint: FIX_SQL } },
    });
    expect(error.message).toMatch(says);
    expect(error.text).not.toMatch(HOST_DETAIL);
    // The engine draws an arrow under a copy of the line, which means nothing once spacing is escaped.
    expect(error.message).not.toMatch(/\n|\^|LINE 1/);
    expect(error.text).toContain(error.message);
  });

  it('is told which line is wrong when it has several', async () => {
    const error = await refusalOf('SELECT fiscal_year,\n  amount\nFROM award_years');
    expect(error.message).toMatch(/"amount" not found/);
    expect(error.message).toMatch(/\(line 2\)$/);
    expect(error.message).not.toMatch(/\n|\^/);
  });

  // The engine quotes the name whole. A pattern that starts over at every blank of it takes half a minute and
  // more, and the whole server stands still meanwhile. The test's time limit is what would tell.
  it.each([
    { name: 'spaces', blank: ' ' },
    { name: 'line breaks', blank: '\n' },
  ])('is told so at once when a name in it holds 200,000 $name', async ({ blank }) => {
    const error = await refusalOf(`SELECT "a${blank.repeat(200_000)}b" FROM award_years`);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_sql', recovery: { hint: FIX_SQL } },
    });
    expect(error.message).toMatch(/not found/);
    expect(error.message).not.toMatch(/\n|\^|LINE \d/);
  });

  it.each([
    // The engine offers read_csv for the first and an extension for the second.
    "SELECT * FROM read_csvv('x')",
    'SELECT ST_Point(1, 2) AS p',
  ])('is not pointed to what it may not use: %s', async (sql) => {
    const error = await refusalOf(sql);
    expect(error.data.reason).toBe('invalid_sql');
    expect(error.text).not.toMatch(/"read_csv"|install|LOAD /i);
  });

  it('fails on a row it reads, and quotes the value', async () => {
    const error = await refusalOf(
      'SELECT CAST(org_state AS INTEGER) AS n FROM award_years WHERE org_state IS NOT NULL',
    );
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'sql_execution_error', recovery: { hint: FIX_EXPRESSION } },
    });
    expect(error.message).toMatch(/Could not convert string 'MN'/);
    expect(error.text).not.toMatch(HOST_DETAIL);
  });

  it.each(['', '   '])('is not there at all: %j', async (sql) => {
    expect((await refusalOf(sql)).code).toBeOneOf([
      JsonRpcErrorCode.InvalidParams,
      JsonRpcErrorCode.ValidationError,
    ]);
  });
});

describe('a query that needs more memory than the canvas has', () => {
  it('is told how to need less, and nothing about settings or scratch files', async () => {
    const shared = getCanvas();
    const small = startCanvas({ defaultMemoryLimitMb: 64 });
    const error = await failureOf(tool, {
      canvas_id: await stageSmallCanvas(),
      sql: 'SELECT list(range) AS everything FROM range(20000000)',
    });
    setCanvas(shared);
    await small.shutdown(createMockContext());
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'sql_execution_error', recovery: { hint: FIX_EXPRESSION } },
    });
    expect(error.message).toMatch(/needs more memory.*[Ff]ilter or aggregate/);
    expect(JSON.stringify(error)).not.toMatch(HOST_DETAIL);
    expect(JSON.stringify(error)).not.toMatch(/\b64\b|\bMiB\b|\bMB\b/);
  });
});

describe('a result too large to send', () => {
  const refuses = async (sql: string) => {
    const error = await failureOf(tool, { canvas_id, row_limit: 10_000, sql });
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'sql_execution_error' },
    });
    expect(error.message).toMatch(/50 million characters.*fewer columns or rows, or aggregate/);
    expect(error.text.length).toBeLessThan(1000);
  };

  it.each([
    { name: 'one long text', sql: "SELECT repeat('x', 50000001) AS x" },
    { name: 'many texts', sql: "SELECT repeat('x', 10000) || range AS x FROM range(6000)" },
  ])('is refused with a way to make it smaller: $name', ({ sql }) => refuses(sql));

  // The engine takes long to hand over lists of this length, so they are given in its place.
  it.each([
    { name: 'short texts, whose quotes and commas count', list: Array(12_500_001).fill('x') },
    { name: 'numbers', list: Array(2_500_001).fill(1) },
    { name: 'lists in lists', list: Array(2_501).fill(Array(1_000).fill(null)) },
  ])('counts what is inside a list: $name', async ({ list }) => {
    answerSelect(async () => ({ columns: ['list'], rowCount: 1, rows: [{ list }] }));
    await refuses(ANY_SELECT);
  });

  it('is sent whole when it is just small enough', async () => {
    const [row] = await rowsOf(canvas_id, "SELECT repeat('x', 1000000) AS x");
    expect(String(row?.x)).toHaveLength(1_000_000);
  });
});

describe('a fault of the engine', () => {
  it('is reported as one, without its text', async () => {
    failSelect(databaseError(`IO Error: Could not read file "${SECRET_PATH}": Input/output error`));
    const error = await refusalOf(ANY_SELECT);
    expect(error.code).toBe(JsonRpcErrorCode.DatabaseError);
    expect(error.message).toMatch(/canvas engine failed/);
    expect(JSON.stringify(error)).not.toMatch(HOST_DETAIL);
  });
});
