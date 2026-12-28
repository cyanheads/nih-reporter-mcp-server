/**
 * @fileoverview What a SELECT over staged rows returns: the figures, the names and types of its columns, where it
 * is cut, and the same table in the text.
 * @module tests/mcp-server/tools/definitions/dataframe-query.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { useCanvas } from '../../../helpers/canvas.js';
import { buildFundingTools, failureOf, rowsOf, runSql } from '../../../helpers/funding-tools.js';
import { cellsOf, countOf, HOSTILE_LINES } from '../../../helpers/markdown.js';
import { addPartialCohort, PARTIAL, stageSmallCanvas } from '../../../helpers/staged-canvas.js';

useCanvas({ shared: true });

let canvas_id: string;
beforeAll(async () => {
  canvas_id = await stageSmallCanvas();
});

const select = (sql: string, row_limit?: number) => runSql(canvas_id, sql, row_limit);

/** The lines of the table in a result's text. */
const tableOf = ({ text }: { text: string }) =>
  text.split('\n').filter((line) => line.startsWith('|'));

describe('what SQL can ask', () => {
  it('sums over award_years, which leaves out what a parent award covers', async () => {
    const answer = await select(
      'SELECT SUM(award_amount) AS dollars, COUNT(*) AS n, COUNT(award_amount) AS with_amount FROM award_years',
    );
    expect(answer).toMatchObject({
      clamped: [],
      columns: ['dollars', 'n', 'with_amount'],
      row_count: 1,
      rows: [{ dollars: 2500, n: '6', with_amount: '5' }],
      truncated: false,
    });
    expect(answer.notice).toBeUndefined();
  });

  it('groups and orders', async () => {
    expect(
      await rowsOf(
        canvas_id,
        'SELECT administering_ic AS ic, SUM(award_amount) AS dollars, MEDIAN(award_amount) AS median FROM award_years GROUP BY 1 HAVING SUM(award_amount) > 0 ORDER BY dollars DESC',
      ),
    ).toEqual([
      { ic: 'NCI', dollars: 1300, median: 200 },
      { ic: 'NIA', dollars: 1200, median: 600 },
    ]);
  });

  it('joins award-years to who paid for them', async () => {
    expect(
      await rowsOf(
        canvas_id,
        'SELECT i.funding_ic, SUM(i.amount) AS paid, COUNT(DISTINCT a.appl_id)::INTEGER AS awards FROM award_years a JOIN award_year_ics i ON i.appl_id = a.appl_id GROUP BY 1 ORDER BY 1',
      ),
    ).toEqual([
      { funding_ic: 'NCI', paid: 1250, awards: 3 },
      { funding_ic: 'NIA', paid: 1250, awards: 3 },
    ]);
  });

  it('totals one cohort through its members', async () => {
    expect(
      await rowsOf(
        canvas_id,
        'SELECT c.complete, SUM(a.award_amount) AS dollars FROM cohorts c JOIN cohort_members m USING (cohort_id) JOIN award_years a USING (appl_id) GROUP BY 1',
      ),
    ).toEqual([{ complete: true, dollars: 2500 }]);
  });

  it('runs window functions over a CTE', async () => {
    expect(
      await rowsOf(
        canvas_id,
        'WITH yearly AS (SELECT fiscal_year, SUM(award_amount) AS dollars FROM award_years GROUP BY 1) SELECT fiscal_year, dollars, SUM(dollars) OVER (ORDER BY fiscal_year) AS running, dollars - LAG(dollars) OVER (ORDER BY fiscal_year) AS change FROM yearly ORDER BY fiscal_year',
      ),
    ).toEqual([
      { fiscal_year: 2022, dollars: 100, running: 100, change: null },
      { fiscal_year: 2023, dollars: 600, running: 700, change: 500 },
      { fiscal_year: 2024, dollars: 1800, running: 2500, change: 1200 },
    ]);
  });

  it('takes comments, a trailing semicolon, and a PIVOT that lists its values', async () => {
    expect(await rowsOf(canvas_id, '-- how many\nSELECT 1 AS one;')).toEqual([{ one: 1 }]);
    expect(
      await rowsOf(
        canvas_id,
        "SELECT * FROM (PIVOT (SELECT fiscal_year, administering_ic, award_amount FROM award_years) ON administering_ic IN ('NCI', 'NIA') USING SUM(award_amount)) ORDER BY fiscal_year",
      ),
    ).toEqual([
      { fiscal_year: 2022, NCI: 100, NIA: null },
      { fiscal_year: 2023, NCI: 200, NIA: 400 },
      { fiscal_year: 2024, NCI: 1000, NIA: 800 },
    ]);
  });
});

describe('the values', () => {
  it('come back as JSON that loses nothing', async () => {
    const answer = await select(
      `SELECT DATE '2024-02-29' AS day, project_start, is_active, 9007199254740993::BIGINT AS big, 0.1::DOUBLE AS tenth, 12.50::DECIMAL(10, 2) AS price, [1, 2] AS list, {'ic': 'NCI', 'paid': [150, 50]} AS nested, MAP {'NIA': 7} AS pairs, '' AS blank, org_name FROM award_years WHERE appl_id = 1003`,
    );
    expect(answer.rows).toEqual([
      {
        day: '2024-02-29',
        project_start: '2021-12-01',
        is_active: null,
        big: '9007199254740993',
        tenth: 0.1,
        price: '12.50',
        list: [1, 2],
        nested: { ic: 'NCI', paid: [150, 50] },
        pairs: [{ key: 'NIA', value: 7 }],
        blank: '',
        org_name: null,
      },
    ]);
    expect(tableOf(answer)).toEqual([
      '| day | project_start | is_active | big | tenth | price | list | nested | pairs | blank | org_name |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      '| 2024-02-29 | 2021-12-01 | NULL | 9007199254740993 | 0.1 | 12.50 | [1,2] | {"ic":"NCI","paid":[150,50]} | [{"key":"NIA","value":7}] |  | NULL |',
    ]);
  });

  it('are NULL where the query made them so, which says nothing about what NIH reported', async () => {
    const answer = await select(
      'SELECT SUM(award_amount) FILTER (WHERE fiscal_year = 1999) AS earlier FROM award_years',
    );
    expect(answer.rows).toEqual([{ earlier: null }]);
    expect(answer.text).toContain('| NULL |');
    expect(answer.text).not.toContain('not reported');
  });

  it('are booleans where the column is one', async () => {
    const answer = await select(
      'SELECT appl_id, is_active FROM award_years WHERE appl_id IN (1001, 1002) ORDER BY appl_id',
    );
    expect(answer.rows).toEqual([
      { appl_id: 1001, is_active: false },
      { appl_id: 1002, is_active: true },
    ]);
    expect(tableOf(answer).slice(2)).toEqual(['| 1001 | false |', '| 1002 | true |']);
  });

  it('keep their spacing and line breaks, and cannot break the table', async () => {
    const sql = "SELECT 'a | b' || chr(10) || '  *c*' AS mark, 'end' AS last";
    expect(await rowsOf(canvas_id, sql)).toEqual([{ mark: 'a | b\n  *c*', last: 'end' }]);

    const { content } = await runToolContract(buildFundingTools().query, { canvas_id, sql });
    const [block] = content;
    const row = block?.type === 'text' ? block.text.split('\n').at(4) : undefined;
    // Two cells, and a space at the start of a line as an entity, which no reader trims.
    expect(cellsOf(String(row))).toEqual(['a \\| b<br>&#32; \\*c\\*', 'end']);
  });

  it.each(HOSTILE_LINES)('cannot turn into markup: $name', async ({ inert, raw }) => {
    const sql = `SELECT '${raw}' AS "${raw}"`;
    const { content, structuredContent } = await runToolContract(buildFundingTools().query, {
      canvas_id,
      sql,
    });
    expect(structuredContent).toMatchObject({ columns: [raw], rows: [{ [raw]: raw }] });
    const text = content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
    expect(countOf(text, inert)).toBe(2);
  });
});

describe('the columns', () => {
  it('keep the order they were selected in, although a name looks like a number', async () => {
    const answer = await select(
      'SELECT \'NCI\' AS ic, 20 AS "2024", 10 AS "2023", 1 AS "0", 5 AS total',
    );
    expect(answer.columns).toEqual(['ic', '2024', '2023', '0', 'total']);
    expect(answer.rows).toEqual([{ ic: 'NCI', 2024: 20, 2023: 10, 0: 1, total: 5 }]);
    expect(tableOf(answer)).toEqual([
      '| ic | 2024 | 2023 | 0 | total |',
      '| --- | --- | --- | --- | --- |',
      '| NCI | 20 | 10 | 1 | 5 |',
    ]);
  });

  it('keeps explicit aliases that resemble generated suffixes', async () => {
    const answer = await select('SELECT 1 AS x, 2 AS "x:1", 3 AS x_1');
    expect(answer.columns).toEqual(['x', 'x:1', 'x_1']);
    expect(answer.rows).toEqual([{ x: 1, 'x:1': 2, x_1: 3 }]);
    expect(tableOf(answer)).toEqual(['| x | x:1 | x_1 |', '| --- | --- | --- |', '| 1 | 2 | 3 |']);
  });

  it('are numbered when a name comes more than once', async () => {
    const answer = await select(
      'SELECT a.appl_id, i.appl_id, i.amount, i.amount FROM award_years a JOIN award_year_ics i USING (appl_id) WHERE a.appl_id = 1001',
    );
    expect(answer.columns).toEqual(['appl_id', 'appl_id:1', 'amount', 'amount:1']);
    expect(answer.rows).toEqual([
      { appl_id: 1001, 'appl_id:1': 1001, amount: 100, 'amount:1': 100 },
    ]);
  });

  it.each([
    { name: 'a repeat that lands on a name of its own', sql: 'SELECT 1 AS a, 2 AS a, 3 AS "a:1"' },
    { name: 'a collision with no rows', sql: 'SELECT 1 AS a, 2 AS a, 3 AS "a:1" WHERE false' },
    { name: 'a name no object can have', sql: 'SELECT 1 AS "__proto__", 2 AS b' },
  ])('are refused when one would hide another: $name', async ({ sql }) => {
    const error = await failureOf(buildFundingTools().query, { canvas_id, sql });
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_sql' },
    });
    expect(error.message).toMatch(/overwrite each other.*\bAS\b/);
  });

  it('are named when no row came back', async () => {
    const answer = await select('SELECT appl_id, award_amount FROM award_years WHERE false');
    expect(answer).toMatchObject({
      columns: ['appl_id', 'award_amount'],
      row_count: 0,
      rows: [],
      truncated: false,
    });
    expect(tableOf(answer)).toEqual(['| appl_id | award_amount |', '| --- | --- |']);
    expect(answer.text).toContain('Rows:** 0');
  });
});

describe('a result longer than row_limit', () => {
  const NUMBERS = 'SELECT range AS i FROM range(150) ORDER BY i';

  it('is cut at 100 rows by default, and says so', async () => {
    const answer = await select(NUMBERS);
    expect(answer).toMatchObject({ clamped: [], row_count: 100, truncated: true });
    expect(answer.rows).toHaveLength(100);
    expect(answer.rows.at(-1)).toEqual({ i: '99' });
    expect(answer.notice).toMatch(/first 100 rows/);
    expect(answer.text).toContain(answer.notice);
    expect(tableOf(answer)).toHaveLength(102);
  });

  it.each([
    { row_limit: 1, rows: 1, truncated: true },
    { row_limit: 149, rows: 149, truncated: true },
    { row_limit: 150, rows: 150, truncated: false },
    { row_limit: 10_000, rows: 150, truncated: false },
  ])('is cut by row_limit $row_limit: $truncated', async ({ row_limit, rows, truncated }) => {
    const answer = await select(NUMBERS, row_limit);
    expect(answer).toMatchObject({ clamped: [], row_count: rows, truncated });
    expect(answer.notice === undefined).toBe(!truncated);
  });

  it('is served at the cap when row_limit is above it', async () => {
    const answer = await select('SELECT range AS i FROM range(10001)', 10_001);
    expect(answer).toMatchObject({
      clamped: [{ applied: 10_000, input: 'row_limit', requested: 10_001 }],
      row_count: 10_000,
      truncated: true,
    });
    expect(answer.text).toContain('row_limit: 10001 requested, 10000 applied');
  });

  it('is refused when row_limit is above a cap that the schema enforces', async () => {
    const strict = buildFundingTools({ clampLimits: false }).query;
    const error = await failureOf(strict, { canvas_id, row_limit: 10_001, sql: NUMBERS });
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.message).toContain('row_limit');
  });

  it.each([0, -1, 1.5])('is refused with a row_limit of %d', async (row_limit) => {
    const error = await failureOf(buildFundingTools().query, {
      canvas_id,
      row_limit,
      sql: NUMBERS,
    });
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
  });
});

describe('a canvas with an unfinished cohort', () => {
  it('says which one, how far it is, and what to do about it', async () => {
    const partial = await stageSmallCanvas();
    await addPartialCohort(partial);
    const answer = await runSql(partial, 'SELECT SUM(award_amount) AS dollars FROM award_years');
    expect(answer.rows).toEqual([{ dollars: 2505 }]);
    expect(answer.notice).toMatch(/unfinished.*\b1 of 3\b.*partial/);
    expect(answer.notice).toContain(PARTIAL);
    expect(answer.notice).toContain('nihreporter_analyze_funding');
    expect(answer.text).toContain(answer.notice);

    const cut = await runSql(partial, 'SELECT appl_id FROM award_years ORDER BY appl_id', 2);
    expect(cut.notice).toMatch(/partial.*first 2 rows/);
  });
});

describe('describe and catalogs of the engine', () => {
  it('can ask for the columns of a staged table', async () => {
    expect((await select('DESCRIBE award_year_ics')).rows.map((row) => row.column_name)).toEqual([
      'appl_id',
      'funding_ic',
      'funding_ic_code',
      'amount',
    ]);
  });
});
