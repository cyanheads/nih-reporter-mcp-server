/**
 * @fileoverview An analysis and the canvas it needs or can do without: none there, none to be had, one that is
 * unknown, expired, or somebody else's, and one that goes while the call is under way.
 * @module tests/mcp-server/tools/definitions/analyze-funding-canvas.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { getCanvas, setCanvas } from '@/services/canvas-accessor.js';
import { getFundingStore } from '@/services/funding/funding-store.js';
import { fundedRow, fundedRows } from '../../../fixtures/funded-rows.js';
import {
  liveCanvases,
  skip,
  spendCall,
  startCanvas,
  stopClock,
  useCanvas,
} from '../../../helpers/canvas.js';
import { pageOf, useFakeNih } from '../../../helpers/fake-nih.js';
import {
  analyze,
  buildFundingTools,
  canvasOf,
  describeCanvas,
  failureOf,
  rowsOf,
  runSql,
  servedBy,
} from '../../../helpers/funding-tools.js';

useCanvas();
const nih = useFakeNih({ requestIntervalMs: 0 });
const tools = buildFundingTools();

const FY2024 = { fiscal_years: [2024] };
const DAY_MS = 24 * 60 * 60 * 1000;

const NOT_FOUND = {
  code: JsonRpcErrorCode.NotFound,
  data: {
    reason: 'canvas_not_found',
    recovery: {
      hint: 'Call nihreporter_analyze_funding without canvas_id to start again; rows read in the last hour come from cache.',
    },
  },
};
const STAGE_AGAIN =
  'Run nihreporter_analyze_funding again with the same filters and fact_limit 0 to stage the rows, then use the canvas_id it returns.';

/** Stages FY2024, which is $20 over two rows. */
const stageTwoRows = async () => {
  nih.projects(servedBy({ 2024: fundedRows(1001, 2, 10) }));
  return canvasOf(await analyze({ ...FY2024, fact_limit: 0 }));
};

/** Asserts that a cohort was totalled in full and that its rows went nowhere, for this reason. */
function expectUnstaged(answer: Awaited<ReturnType<typeof analyze>>, because: RegExp): void {
  expect(answer).toMatchObject({
    cohort: { complete: true, matched_rows: 12, read_rows: 12 },
    guidance: null,
    staged: null,
    totals: { award_years: 12, total_award_amount: 120 },
  });
  expect(answer.award_years).toHaveLength(10);
  expect(answer.truncated).toBe(true);
  expect(answer.notice).toMatch(/^The rows weren't staged, because /);
  expect(answer.notice).toMatch(because);
  expect(answer.text).toContain(answer.notice);
  expect(answer.text).toContain('Nothing was staged.');
}

describe('where no canvas came up', () => {
  it('a cohort is totalled all the same', async () => {
    setCanvas(undefined);
    nih.projects(fundedRows(1001, 12, 10));
    expectUnstaged(await analyze(FY2024), /can't run a canvas/);
  });

  it('a canvas_id is not found, before NIH is asked for anything', async () => {
    setCanvas(undefined);
    expect(await failureOf(tools.analyze, { ...FY2024, canvas_id: 'AAAAAAAAAA' })).toMatchObject(
      NOT_FOUND,
    );
    expect(nih.requests).toHaveLength(0);
  });
});

describe('where every canvas is taken', () => {
  /** Leaves the one canvas this server can hold with FY2024 on it. */
  const takeTheOnlyCanvas = () => {
    startCanvas({ maxCanvasesPerTenant: 1 });
    return stageTwoRows();
  };

  it('a cohort that fits in one call is totalled all the same', async () => {
    await takeTheOnlyCanvas();
    nih.projects(fundedRows(2001, 12, 10));
    expectUnstaged(await analyze({ fiscal_years: [2023] }), /as many live canvases as it can hold/);
  });

  it('a cohort that needs one is refused after one page', async () => {
    await takeTheOnlyCanvas();
    nih.projects(fundedRows(2001, 5001, 10));
    const error = await failureOf(tools.analyze, { fiscal_years: [2023] });
    const hint =
      'Reuse a canvas_id you already hold, or retry later. Cohorts up to 5,000 rows need no canvas in nihreporter_analyze_funding.';
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: { reason: 'canvas_capacity_exhausted', recovery: { hint } },
    });
    expect(error.text).toContain(hint);
    expect(nih.requests).toHaveLength(2);
  });

  it('the canvas that is there takes another cohort', async () => {
    const canvas_id = await takeTheOnlyCanvas();
    nih.projects(fundedRows(2001, 3, 10));
    const answer = await analyze({ canvas_id, fiscal_years: [2023] });
    expect(answer.staged).toMatchObject({ canvas_id, rows: 5 });
  });

  it('a read cut short ends in what cut it short, with nowhere to keep its page', async () => {
    await takeTheOnlyCanvas();
    stopClock();
    nih.projects((request) => {
      spendCall();
      return pageOf(fundedRows(2001, 600, 10), request);
    });
    const error = await failureOf(tools.analyze, { fiscal_years: [2023] });
    expect(error.data.reason).toBe('deadline_exceeded');
  });
});

describe('a canvas that cannot be used', () => {
  it('is reported before NIH is asked for anything when the id is unknown', async () => {
    const error = await failureOf(tools.analyze, { ...FY2024, canvas_id: 'AAAAAAAAAA' });
    expect(error).toMatchObject(NOT_FOUND);
    expect(error.text).toContain(NOT_FOUND.data.recovery.hint);
    expect(nih.requests).toHaveLength(0);
  });

  it.each(['df_abc123', 'too short', 'AAAAAAAAAAA', "a'; DROP --"])(
    'is refused as an argument when the id is %j',
    async (canvas_id) => {
      const error = await failureOf(tools.analyze, { ...FY2024, canvas_id });
      expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(nih.requests).toHaveLength(0);
    },
  );

  it('is not found a day after its last use, by any of the tools', async () => {
    stopClock();
    startCanvas();
    const canvas_id = await stageTwoRows();
    const sent = nih.requests.length;
    skip(DAY_MS - 1);
    expect(await rowsOf(canvas_id, 'SELECT COUNT(*) AS n FROM award_years')).toEqual([{ n: '2' }]);

    // That query gave it another day.
    skip(DAY_MS - 1);
    expect((await describeCanvas(canvas_id)).cohorts).toHaveLength(1);
    skip(DAY_MS);
    expect(await failureOf(tools.analyze, { ...FY2024, canvas_id })).toMatchObject(NOT_FOUND);
    for (const failure of [
      failureOf(tools.describe, { canvas_id }),
      failureOf(tools.query, { canvas_id, sql: 'SELECT 1 AS one' }),
    ]) {
      expect(await failure).toMatchObject({
        code: JsonRpcErrorCode.NotFound,
        data: { reason: 'canvas_not_found', recovery: { hint: STAGE_AGAIN } },
      });
    }
    expect(nih.requests).toHaveLength(sent);
  });

  it("is not found when it is another tenant's, and stays as it was", async () => {
    const canvas_id = await stageTwoRows();
    const other = { tenantId: 'another-tenant' };
    expect(
      await failureOf(tools.analyze, { canvas_id, fiscal_years: [2023] }, other),
    ).toMatchObject(NOT_FOUND);
    expect((await failureOf(tools.describe, { canvas_id }, other)).data.reason).toBe(
      'canvas_not_found',
    );
    expect(
      (await failureOf(tools.query, { canvas_id, sql: 'SELECT 1 AS one' }, other)).data.reason,
    ).toBe('canvas_not_found');
    expect((await describeCanvas(canvas_id)).cohorts).toHaveLength(1);
  });
});

describe('a canvas that goes while a call is under way', () => {
  /** Serves `rows`, and does away with the canvas as NIH is asked for them. */
  const loseCanvas = (canvas_id: string, rows: ReturnType<typeof fundedRows>, last = 0) => {
    const service = getCanvas();
    nih.projects((request) => {
      if (request.body.offset >= last) void service?.drop(canvas_id, createMockContext());
      return pageOf(rows, request);
    });
  };

  it('costs a cohort that was read whole nothing but its staging', async () => {
    const canvas_id = await stageTwoRows();
    loseCanvas(canvas_id, fundedRows(2001, 12, 10));
    expectUnstaged(
      await analyze({ canvas_id, fiscal_years: [2023] }),
      /the canvas expired during this call/,
    );
    expect(liveCanvases()).toBe(0);
  });

  it('ends a cohort that needed the rows already on it', async () => {
    stopClock();
    nih.projects((request) => {
      spendCall();
      return pageOf(fundedRows(1001, 600, 10), request);
    });
    const canvas_id = canvasOf(await analyze(FY2024));
    loseCanvas(canvas_id, fundedRows(1001, 600, 10));
    expect(await failureOf(tools.analyze, { ...FY2024, canvas_id })).toMatchObject(NOT_FOUND);
  });

  it('ends a cohort that is still unfinished', async () => {
    const canvas_id = await stageTwoRows();
    stopClock();
    const rows = fundedRows(2001, 1200, 10);
    const service = getCanvas();
    nih.projects((request) => {
      if (request.body.offset === 500) {
        void service?.drop(canvas_id, createMockContext());
        spendCall();
      }
      return pageOf(rows, request);
    });
    expect(await failureOf(tools.analyze, { canvas_id, fiscal_years: [2023] })).toMatchObject(
      NOT_FOUND,
    );
  });

  it('costs a cohort nothing but its staging when it goes before the first page is asked for', async () => {
    const canvas_id = await stageTwoRows();
    const service = getCanvas();
    const rows = fundedRows(2001, 12, 10);
    nih.projects((request) => {
      // The first request checks the study section, which no table lists.
      if (request.body.limit < 500) void service?.drop(canvas_id, createMockContext());
      return pageOf(rows, request);
    });
    expectUnstaged(
      await analyze({ canvas_id, study_sections: ['QQQQ'] }),
      /the canvas expired during this call/,
    );
  });

  it('ends a cohort too large for one call after its first page', async () => {
    const canvas_id = await stageTwoRows();
    const service = getCanvas();
    const rows = fundedRows(2001, 5001, 10);
    nih.projects((request) => {
      if (request.body.limit < 500) void service?.drop(canvas_id, createMockContext());
      return pageOf(rows, request);
    });
    const sent = nih.requests.length;
    expect(await failureOf(tools.analyze, { canvas_id, study_sections: ['QQQQ'] })).toMatchObject(
      NOT_FOUND,
    );
    // The check of the study section, and one page.
    expect(nih.requests).toHaveLength(sent + 2);
  });

  it('costs a complete cohort nothing but its staging when it goes while its rows are read back', async () => {
    const canvas_id = await stageTwoRows();
    const service = getCanvas();
    const store = getFundingStore();
    const load = store?.load.bind(store);
    if (!store || !load) throw new Error('This test needs a canvas.');
    vi.spyOn(store, 'load').mockImplementationOnce((canvas, call) => {
      void service?.drop(canvas_id, createMockContext());
      return load(canvas, call);
    });
    const answer = await analyze({ ...FY2024, canvas_id });
    expect(answer).toMatchObject({
      cohort: { complete: true, read_rows: 2 },
      staged: null,
      totals: { award_years: 2 },
    });
    expect(answer.notice).toMatch(/the canvas expired during this call/);
  });
});

describe('a canvas of its own', () => {
  it('comes with each call that names none', async () => {
    nih.projects([fundedRow(1001, 10)]);
    const [one, other] = await Promise.all([
      analyze({ ...FY2024, fact_limit: 0 }),
      analyze({ ...FY2024, fact_limit: 0 }),
    ]);
    expect(canvasOf(one)).not.toBe(canvasOf(other));
    expect((await runSql(canvasOf(one), 'SELECT COUNT(*) AS n FROM cohorts')).rows).toEqual([
      { n: '1' },
    ]);
  });

  it('is given up when the call fails after starting one', async () => {
    nih.projects((request) =>
      request.body.offset === 0
        ? pageOf(fundedRows(1001, 5001, 10), request)
        : { status: 400, body: { message: 'Not a valid request.' } },
    );
    const error = await failureOf(tools.analyze, FY2024);
    expect(error.data.reason).toBe('upstream_rejected');
    expect(liveCanvases()).toBe(0);
  });
});
