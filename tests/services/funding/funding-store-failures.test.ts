/**
 * @fileoverview What is left on a canvas when a write fails, a caller leaves, or two calls want it at once: never
 * a cohort that says it is complete and isn't, and never a row lost.
 * @module tests/services/funding/funding-store-failures.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { StagedData } from '@/services/funding/funding-store.js';
import { centerRow, fundedRow, fundedRows, subprojectRow } from '../../fixtures/funded-rows.js';
import { awards } from '../../helpers/award-rows.js';
import { openCall } from '../../helpers/calls.js';
import {
  failWrite,
  fundingStore,
  holdDeadlines,
  holdWrite,
  liveCanvases,
  passDeadlines,
  SECRET_PATH,
  spendCall,
  stopClock,
  useCanvas,
} from '../../helpers/canvas.js';
import { rejectionOf } from '../../helpers/fake-clock.js';
import { pageOf, useFakeNih } from '../../helpers/fake-nih.js';
import {
  analyze,
  buildFundingTools,
  canvasOf,
  describeCanvas,
  failureOf,
  rowsOf,
  runSql,
  servedBy,
} from '../../helpers/funding-tools.js';

useCanvas();
const nih = useFakeNih({ requestIntervalMs: 0 });
const tools = buildFundingTools();

const A = 'a'.repeat(12);
const B = 'b'.repeat(12);
const C = 'c'.repeat(12);

const whole = (cohort_id: string, matched_rows: number) => ({
  cohort_id,
  filters: [],
  matched_rows,
  resumedFrom: null,
});

const COUNTED = 'SELECT SUM(award_amount) AS dollars, COUNT(*) AS n FROM award_years';

describe('a write that fails under the first cohort of a canvas', () => {
  it.each([
    'award_years_all',
    'award_year_ics_all',
    'award_years',
    'award_year_ics',
    'cohort_members',
    'cohorts',
  ] as const)('at %s leaves nothing staged, and a retry puts it right', async (step) => {
    const store = fundingStore();
    const ctx = createMockContext();
    const canvas = await store.create(ctx);
    const rows = awards(fundedRow(1001, 100), fundedRow(1002, 250));

    failWrite(step);
    const error = await rejectionOf(store.merge(canvas, whole(A, 2), rows, openCall()));
    expect(error.code).toBe(JsonRpcErrorCode.DatabaseError);
    expect(error.message).not.toContain(SECRET_PATH);
    expect(await store.position(canvas, A, openCall())).toBeNull();
    expect((await describeCanvas(canvas.canvasId)).cohorts).toEqual([]);

    const repaired = await store.merge(canvas, whole(A, 2), rows, openCall());
    expect(repaired.cohorts.get(A)).toMatchObject({ complete: true, read_rows: 2 });
    expect(await store.load(canvas, openCall())).toEqual(repaired);
    expect(await rowsOf(canvas.canvasId, COUNTED)).toEqual([{ dollars: 350, n: '2' }]);
  });
});

describe('a write that fails under a cohort added beside another', () => {
  let canvas_id: string;
  /** FY2024 is $300. FY2023 adds $90 for a center, which uncounts the $40 subproject that FY2024 stood in for. */
  const FY2023 = { fiscal_years: [2023] };

  beforeEach(async () => {
    nih.projects(
      servedBy({
        2023: [centerRow(2009, 90), fundedRow(2010, 7)],
        tides: [fundedRow(1001, 100), fundedRow(1002, 160), subprojectRow(1003, 40)],
      }),
    );
    canvas_id = canvasOf(await analyze({ fact_limit: 0, text: 'tides' }));
  });

  it.each([
    { step: 'award_years_all', nth: 1 },
    { step: 'award_year_ics_all', nth: 1 },
    { step: 'cohort_members', nth: 1 },
    { step: 'cohorts', nth: 2 },
  ] as const)(
    'at $step says the cohort is unfinished until a retry finishes it',
    async ({ nth, step }) => {
      failWrite(step, nth);
      const error = await failureOf(tools.analyze, { ...FY2023, canvas_id });
      expect(error.code).toBe(JsonRpcErrorCode.DatabaseError);
      expect(error.text).not.toMatch(/mcp-canvas|duckdb|No space/i);

      const between = await describeCanvas(canvas_id);
      expect(between.cohorts.map(({ complete, matched_rows }) => [complete, matched_rows])).toEqual(
        [
          [true, 3],
          [false, 2],
        ],
      );
      expect((await runSql(canvas_id, COUNTED)).notice).toMatch(/unfinished.*partial/);
      const first = await analyze({ canvas_id, text: 'tides' });
      expect(first.totals).toMatchObject({ award_years: 3, total_award_amount: 300 });
      expect(first.staged?.combined_totals).toBeNull();

      const repaired = await analyze({ ...FY2023, canvas_id });
      expect(repaired.cohort).toMatchObject({ complete: true, read_rows: 2 });
      expect(repaired.totals).toMatchObject({ award_years: 2, total_award_amount: 97 });
      // 100 + 160 + 90 + 7: the center covers its $40 subproject.
      expect(repaired.staged).toMatchObject({
        combined_totals: { award_years: 4, subprojects_counted: 0, total_award_amount: 357 },
        rows: 5,
      });
      const after = await runSql(canvas_id, COUNTED);
      expect(after.rows).toEqual([{ dollars: 357, n: '4' }]);
      expect(after.notice).toBeUndefined();
    },
  );

  it('at the first record of the cohort changes nothing on the canvas', async () => {
    failWrite('cohorts', 1);
    await failureOf(tools.analyze, { ...FY2023, canvas_id });
    expect((await describeCanvas(canvas_id)).cohorts).toHaveLength(1);
    const between = await runSql(canvas_id, COUNTED);
    expect(between.rows).toEqual([{ dollars: 300, n: '3' }]);
    expect(between.notice).toBeUndefined();

    const repaired = await analyze({ ...FY2023, canvas_id });
    expect(repaired.staged?.combined_totals).toMatchObject({ total_award_amount: 357 });
  });
});

describe('a write that fails under a cohort that was complete', () => {
  it('while it is read again leaves it unfinished, to be read from the start', async () => {
    const store = fundingStore();
    const ctx = createMockContext();
    const canvas = await store.create(ctx);
    await store.merge(
      canvas,
      whole(A, 2),
      awards(fundedRow(1001, 1), fundedRow(1002, 2)),
      openCall(),
    );
    await store.merge(canvas, whole(B, 1), awards(fundedRow(3001, 32)), openCall());

    // Row 1002 left the set. Its row goes before the list that names it does.
    failWrite('cohort_members');
    const again = awards(fundedRow(1001, 1), fundedRow(1004, 8));
    await rejectionOf(store.merge(canvas, whole(A, 2), again, openCall()));
    expect(await store.position(canvas, A, openCall())).toEqual({
      complete: false,
      lastApplId: null,
      matchedRows: 2,
      rowsRead: 0,
    });

    await store.merge(canvas, whole(A, 2), again, openCall());
    expect(await store.position(canvas, A, openCall())).toMatchObject({
      complete: true,
      lastApplId: 1004,
    });
    expect(await rowsOf(canvas.canvasId, COUNTED)).toEqual([{ dollars: 41, n: '3' }]);
  });
});

describe('a write that fails under a cohort being continued', () => {
  it.each(['award_years_all', 'award_year_ics_all', 'cohort_members', 'cohorts'] as const)(
    'at %s keeps it unfinished, and the next call finishes it',
    async (step) => {
      const rows = fundedRows(1001, 600, 10);
      stopClock();
      nih.projects((request) => {
        spendCall();
        return pageOf(rows, request);
      });
      const canvas_id = canvasOf(await analyze({ fiscal_years: [2024] }));
      nih.projects(rows);

      failWrite(step);
      await failureOf(tools.analyze, { canvas_id, fiscal_years: [2024] });
      expect((await describeCanvas(canvas_id)).cohorts).toMatchObject([
        { complete: false, matched_rows: 600, read_rows: 500 },
      ]);

      const again = await analyze({ canvas_id, fiscal_years: [2024] });
      expect(again).toMatchObject({
        cohort: { complete: true, read_rows: 600 },
        staged: { rows: 600 },
        totals: { award_years: 600, total_award_amount: 6000 },
      });
      expect(await rowsOf(canvas_id, COUNTED)).toEqual([{ dollars: 6000, n: '600' }]);
    },
  );
});

describe('a caller who cancels', () => {
  it('partway through a write ends the call, and the next one completes the cohort', async () => {
    nih.projects(servedBy({ 2023: fundedRows(2001, 600, 10), 2024: [fundedRow(1001, 100)] }));
    const canvas_id = canvasOf(await analyze({ fact_limit: 0, fiscal_years: [2024] }));

    const caller = new AbortController();
    const held = holdWrite('award_year_ics_all');
    const input = { canvas_id, fiscal_years: [2023] };
    const cancelled = failureOf(tools.analyze, input, { signal: caller.signal });
    await held.reached;
    caller.abort(new Error('The user pressed stop.'));
    held.release();
    expect((await cancelled).code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect((await describeCanvas(canvas_id)).cohorts).toMatchObject([
      { complete: true },
      { complete: false, matched_rows: 600 },
    ]);

    const again = await analyze(input);
    expect(again).toMatchObject({
      cohort: { complete: true, read_rows: 600 },
      staged: { combined_totals: { award_years: 601, total_award_amount: 6100 } },
      totals: { award_years: 600, total_award_amount: 6000 },
    });
  });

  it('leaves no canvas behind when the call had started one', async () => {
    nih.projects(fundedRows(1001, 3, 10));
    const caller = new AbortController();
    const held = holdWrite('award_years_all');
    const cancelled = failureOf(
      tools.analyze,
      { fact_limit: 0, fiscal_years: [2024] },
      { signal: caller.signal },
    );
    await held.reached;
    expect(liveCanvases()).toBe(1);
    caller.abort();
    held.release();
    expect((await cancelled).code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(liveCanvases()).toBe(0);
  });
});

describe('two calls on one canvas', () => {
  it('that add different cohorts at once lose nothing', async () => {
    nih.projects(
      servedBy({
        2022: fundedRows(1601, 700, 1),
        2023: fundedRows(1501, 600, 1),
        2024: fundedRows(1001, 3, 1),
      }),
    );
    const canvas_id = canvasOf(await analyze({ fact_limit: 0, fiscal_years: [2024] }));
    const both = await Promise.all([
      analyze({ canvas_id, fiscal_years: [2023] }),
      analyze({ canvas_id, fiscal_years: [2022] }),
    ]);
    expect(both.map(({ cohort }) => [cohort.complete, cohort.read_rows])).toEqual([
      [true, 600],
      [true, 700],
    ]);
    // Rows 1601 to 2100 are in both: 3 + 600 + 700 - 500.
    expect(await rowsOf(canvas_id, COUNTED)).toEqual([{ dollars: 803, n: '803' }]);
    expect(
      await rowsOf(canvas_id, 'SELECT read_rows, complete FROM cohorts ORDER BY read_rows'),
    ).toEqual([
      { read_rows: 3, complete: true },
      { read_rows: 600, complete: true },
      { read_rows: 700, complete: true },
    ]);
    expect(await rowsOf(canvas_id, 'SELECT COUNT(*) AS n FROM cohort_members')).toEqual([
      { n: '1303' },
    ]);
  });

  it('that add the same cohort at once stage it once', async () => {
    nih.projects(servedBy({ 2023: fundedRows(2001, 4, 10), 2024: fundedRows(1001, 3, 1) }));
    const canvas_id = canvasOf(await analyze({ fact_limit: 0, fiscal_years: [2024] }));
    const input = { canvas_id, fiscal_years: [2023] };
    const both = await Promise.all([analyze(input), analyze(input)]);
    for (const answer of both) {
      expect(answer.totals).toMatchObject({ award_years: 4, total_award_amount: 40 });
      expect(answer.staged).toMatchObject({ rows: 7 });
    }
    expect(await rowsOf(canvas_id, 'SELECT COUNT(*) AS n FROM cohorts')).toEqual([{ n: '2' }]);
  });

  it('take turns, and one that gives up waiting is passed over', async () => {
    const store = fundingStore();
    const canvas = await store.create(createMockContext());
    const caller = new AbortController();
    const held = holdWrite('award_years_all');

    const first = store.merge(canvas, whole(A, 1), awards(fundedRow(1001, 1)), openCall());
    await held.reached;
    const second = rejectionOf(
      store.merge(canvas, whole(B, 1), awards(fundedRow(1002, 2)), openCall(caller.signal)),
    );
    const third = store.merge(canvas, whole(C, 1), awards(fundedRow(1003, 4)), openCall());

    caller.abort();
    // It leaves at once, while the first is still writing.
    expect((await second).code).toBe(JsonRpcErrorCode.RequestCancelled);
    held.release();
    await first;
    expect([...(await third).cohorts.keys()]).toEqual([A, C]);
    expect(await rowsOf(canvas.canvasId, COUNTED)).toEqual([{ dollars: 5, n: '2' }]);
  });

  it('go on after the first of them fails', async () => {
    const store = fundingStore();
    const canvas = await store.create(createMockContext());
    failWrite('award_years_all');
    const first = rejectionOf(
      store.merge(canvas, whole(A, 1), awards(fundedRow(1001, 1)), openCall()),
    );
    const second = store.merge(canvas, whole(B, 1), awards(fundedRow(1002, 2)), openCall());
    expect((await first).code).toBe(JsonRpcErrorCode.DatabaseError);
    expect([...(await second).cohorts.keys()]).toEqual([B]);
  });

  it('never wait for each other on different canvases', async () => {
    const store = fundingStore();
    const [one, other] = await Promise.all([
      store.create(createMockContext()),
      store.create(createMockContext()),
    ]);
    const held = holdWrite('award_years_all');
    const slow = store.merge(one, whole(A, 1), awards(fundedRow(1001, 1)), openCall());
    await held.reached;
    const quick = await store.merge(other, whole(A, 1), awards(fundedRow(1001, 1)), openCall());
    expect(quick.cohorts.get(A)?.complete).toBe(true);
    held.release();
    await slow;
  });
});

describe('a canvas with ten calls in line', () => {
  it('turns the next one away at once, and serves the ten', async () => {
    nih.projects(servedBy({ 2023: fundedRows(2001, 4, 10), 2024: fundedRows(1001, 3, 1) }));
    const canvas_id = canvasOf(await analyze({ fact_limit: 0, fiscal_years: [2024] }));
    const held = holdWrite('award_years_all');
    const writing = analyze({ canvas_id, fiscal_years: [2023] });
    await held.reached;
    const inLine = Array.from({ length: 10 }, () => describeCanvas(canvas_id));
    await new Promise((resolve) => setImmediate(resolve));

    const refusals = await Promise.all([
      failureOf(tools.describe, { canvas_id }),
      failureOf(tools.analyze, { canvas_id, fiscal_years: [2024] }),
    ]);
    for (const { code, data, message, text } of refusals) {
      expect(code).toBe(JsonRpcErrorCode.RateLimited);
      expect(data).toMatchObject({ reason: 'canvas_busy', retryable: true });
      expect(message).toMatch(/10 calls are already waiting/);
      expect(text).toContain(data.recovery?.hint);
    }
    held.release();
    expect((await writing).cohort.complete).toBe(true);
    for (const { cohorts } of await Promise.all(inLine)) expect(cohorts).toHaveLength(2);
  });
});

describe('a cohort read whole while other calls take the canvas', () => {
  /** Reads FY2023 for a canvas that holds FY2024. While its page is on the way, another call starts to write. */
  async function readWhileWriting(crowd: number) {
    nih.projects(servedBy({ 2024: fundedRows(1001, 3, 1) }));
    const canvas_id = canvasOf(await analyze({ fact_limit: 0, fiscal_years: [2024] }));
    const canvas = await fundingStore().open(canvas_id, createMockContext());
    const held = holdWrite('award_years_all');
    const others: Promise<unknown>[] = [];
    nih.projects((request) => {
      others.push(
        fundingStore().merge(canvas, whole(B, 1), awards(fundedRow(3001, 1)), openCall()),
        ...Array.from({ length: crowd }, () => describeCanvas(canvas_id)),
      );
      return pageOf(fundedRows(2001, 4, 10), request);
    });
    holdDeadlines();
    const answer = analyze({ canvas_id, fiscal_years: [2023] });
    await held.reached;
    for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setImmediate(resolve));
    return { answer, canvas_id, held, others };
  }

  it('is totalled without being staged once its time runs out in line', async () => {
    const { answer, canvas_id, held, others } = await readWhileWriting(0);
    passDeadlines();
    const { cohort, notice, staged, totals } = await answer;
    expect(cohort).toMatchObject({ complete: true, read_rows: 4 });
    expect(totals).toMatchObject({ award_years: 4, total_award_amount: 40 });
    expect(staged).toBeNull();
    expect(notice).toMatch(/canvas stayed busy/);
    held.release();
    await Promise.all(others);
    expect((await describeCanvas(canvas_id)).cohorts).toHaveLength(2);
  });

  it('is totalled without being staged when the line is full', async () => {
    const { answer, held, others } = await readWhileWriting(10);
    const { notice, staged, totals } = await answer;
    expect(totals).toMatchObject({ award_years: 4, total_award_amount: 40 });
    expect(staged).toBeNull();
    expect(notice).toMatch(/calls were already waiting for the canvas/);
    held.release();
    await Promise.all(others);
  });
});

describe('a cohort read again by another call while this one reads', () => {
  it('is answered from what the other call left on the canvas', async () => {
    const before = fundedRows(1001, 600, 10);
    stopClock();
    nih.projects((request) => {
      spendCall();
      return pageOf(before, request);
    });
    const first = await analyze({ fiscal_years: [2024] });
    expect(first.cohort).toMatchObject({ complete: false, read_rows: 500 });
    const canvas_id = canvasOf(first);

    // While this call waits for its page, the other one finds row 1500 gone and $5 more on row 1001.
    const after = [fundedRow(1001, 15), ...fundedRows(1002, 498, 10), ...fundedRows(1501, 100, 10)];
    const { cohort_id, filters } = first.cohort;
    const ctx = createMockContext();
    const canvas = await fundingStore().open(canvas_id, ctx);
    let other: Promise<StagedData> | undefined;
    nih.projects((request) => {
      other = fundingStore().merge(
        canvas,
        { ...whole(cohort_id, 599), filters },
        awards(...after),
        openCall(),
      );
      return pageOf(before, request);
    });
    const late = await analyze({ canvas_id, fiscal_years: [2024] });

    expect((await other)?.rows.size).toBe(599);
    expect(late).toMatchObject({
      cohort: { complete: true, matched_rows: 599, read_rows: 599 },
      staged: { rows: 599 },
      totals: { award_years: 599, total_award_amount: 5995 },
    });
    expect(await rowsOf(canvas_id, COUNTED)).toEqual([{ dollars: 5995, n: '599' }]);
  });
});

describe('a call that runs out of time', () => {
  it('while its rows are written still stages them and answers', async () => {
    nih.projects(fundedRows(1001, 12, 10));
    holdDeadlines();
    const held = holdWrite('award_years_all');
    const answer = analyze({ fact_limit: 0, fiscal_years: [2024] });
    await held.reached;
    passDeadlines();
    held.release();
    expect(await answer).toMatchObject({
      cohort: { complete: true, read_rows: 12 },
      staged: { rows: 12 },
      totals: { award_years: 12, total_award_amount: 120 },
    });
  });

  it('while another holds the canvas says so', async () => {
    nih.projects(servedBy({ 2023: fundedRows(2001, 4, 10), 2024: fundedRows(1001, 3, 1) }));
    const canvas_id = canvasOf(await analyze({ fact_limit: 0, fiscal_years: [2024] }));
    holdDeadlines();
    const held = holdWrite('award_years_all');
    const writing = analyze({ canvas_id, fiscal_years: [2023] });
    await held.reached;

    const waiting = failureOf(tools.analyze, { canvas_id, fiscal_years: [2024] });
    const describing = failureOf(tools.describe, { canvas_id });
    // Both have to be in line before the time runs out.
    await new Promise((resolve) => setImmediate(resolve));
    passDeadlines();
    expect(await waiting).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'deadline_exceeded' },
    });
    expect(await describing).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: {
        reason: 'query_timeout',
        recovery: {
          hint: 'Another call is still writing to this canvas. Call nihreporter_dataframe_describe again in a few seconds.',
        },
      },
    });
    held.release();
    expect((await writing).cohort.complete).toBe(true);
    expect((await describeCanvas(canvas_id)).cohorts).toHaveLength(2);
  });
});
