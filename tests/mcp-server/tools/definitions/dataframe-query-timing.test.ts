/**
 * @fileoverview A query beside other calls and against the clock: it waits for no writer, stops at the deadline,
 * and stops when its caller does.
 * @module tests/mcp-server/tools/definitions/dataframe-query-timing.test
 */

import { CanvasInstance } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it, vi } from 'vitest';
import { fundedRows } from '../../../fixtures/funded-rows.js';
import { holdDeadlines, holdWrite, passDeadlines, useCanvas } from '../../../helpers/canvas.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import {
  analyze,
  buildFundingTools,
  failureOf,
  rowsOf,
  runSql,
} from '../../../helpers/funding-tools.js';
import { stageSmallCanvas } from '../../../helpers/staged-canvas.js';

useCanvas();
const nih = useFakeNih({ requestIntervalMs: 0 });
const { query: tool } = buildFundingTools();

/** Ten thousand million pairs, which take far longer than any test. */
const ENDLESS =
  'SELECT COUNT(*) AS n FROM range(100000) a, range(100000) b WHERE (a.range * b.range) % 7 = 3';

/** Runs `then` as soon as the engine has been given the endless query. */
function whenRunning(then: () => void): void {
  const { query } = CanvasInstance.prototype;
  vi.spyOn(CanvasInstance.prototype, 'query').mockImplementation(function (
    this: CanvasInstance,
    ...args
  ) {
    const running = query.apply(this, args);
    if (args[0] === ENDLESS) then();
    return running;
  });
}

describe('a query that outlasts its call', () => {
  it('is stopped at the deadline, and the canvas is still good', async () => {
    const canvas_id = await stageSmallCanvas();
    holdDeadlines();
    whenRunning(passDeadlines);
    const error = await failureOf(tool, { canvas_id, sql: ENDLESS });
    const hint = 'Filter or aggregate before joining, then call nihreporter_dataframe_query again.';
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'query_timeout', recovery: { hint } },
    });
    expect(error.text).toContain(hint);
    expect(await rowsOf(canvas_id, 'SELECT COUNT(*) AS n FROM award_years')).toEqual([{ n: '6' }]);
  });

  it('is stopped when its caller cancels, which is no timeout', async () => {
    const canvas_id = await stageSmallCanvas();
    const caller = new AbortController();
    whenRunning(() => caller.abort());
    const error = await failureOf(tool, { canvas_id, sql: ENDLESS }, { signal: caller.signal });
    expect(error.code).toBe(JsonRpcErrorCode.RequestCancelled);
  });
});

describe('a query while another call writes to the canvas', () => {
  it('reads what was there before, and says that a cohort is on its way', async () => {
    const canvas_id = await stageSmallCanvas();
    nih.projects(fundedRows(5001, 4, 10));
    const held = holdWrite('award_years_all');
    const writing = analyze({ canvas_id, fiscal_years: [2024] });
    await held.reached;

    const during = await runSql(canvas_id, 'SELECT SUM(award_amount) AS dollars FROM award_years');
    expect(during.rows).toEqual([{ dollars: 2500 }]);
    expect(during.notice).toMatch(/unfinished.*partial/);

    held.release();
    await writing;
    const after = await runSql(canvas_id, 'SELECT SUM(award_amount) AS dollars FROM award_years');
    expect(after.rows).toEqual([{ dollars: 2540 }]);
    expect(after.notice).toBeUndefined();
  });
});
