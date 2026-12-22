/**
 * @fileoverview What happens to a call that runs out of time, or whose caller cancels, at each place it can be:
 * in the queue, on the wire, between retries, and before anything is sent.
 * @module tests/services/reporter/reporter-deadline.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it, vi } from 'vitest';
import type { CallBudget } from '@/services/reporter/call-budget.js';
import {
  disposeReporterService,
  getReporterService,
  initReporterService,
  isRetryable,
} from '@/services/reporter/reporter-service.js';
import { projectRows } from '../../fixtures/source-rows.js';
import { openCall, openCallWithTimeLeft } from '../../helpers/calls.js';
import { rejectionOf, settle, useFakeClock } from '../../helpers/fake-clock.js';
import { useFakeNih } from '../../helpers/fake-nih.js';

useFakeClock();
const nih = useFakeNih();

const searchYear = (year: number, call: CallBudget) =>
  getReporterService().searchProjects(
    { criteria: { fiscal_years: [year] }, fields: [], limit: 25 },
    call,
  );

const NEVER = { delayMs: Number.POSITIVE_INFINITY };

/** Milliseconds from now until `promise` settles. */
const timeTo = async (promise: Promise<unknown>) => {
  const from = Date.now();
  await settle(promise);
  return Date.now() - from;
};

describe('deadline', () => {
  it('ends a call that NIH never answers, sending nothing in its last three seconds', async () => {
    nih.projects(() => NEVER);
    const failed = rejectionOf(searchYear(2024, openCall()));
    // Two requests of 20 seconds and the waits of one and two seconds behind them.
    expect(await timeTo(failed)).toBe(43_000);
    const error = await failed;
    expect(error.code).toBe(JsonRpcErrorCode.Timeout);
    expect(error.data).toEqual({ reason: 'deadline_exceeded' });
    expect(isRetryable(error)).toBe(true);
    expect(nih.requests.map(({ atMs }) => atMs)).toEqual([0, 21_000]);
  });

  it('takes back a request still unanswered when time runs out', async () => {
    const call = await openCallWithTimeLeft(5000);
    nih.projects(() => ({ delayMs: 10_000 }));
    const failed = rejectionOf(searchYear(2024, call));
    expect(await timeTo(failed)).toBe(5000);
    expect((await failed).data?.reason).toBe('deadline_exceeded');
    expect(nih.requests.map(({ aborted }) => aborted)).toEqual([true]);
  });

  it.each([2999, 0])('sends nothing with %i ms left', async (leftMs) => {
    const call = await openCallWithTimeLeft(leftMs);
    nih.projects([]);
    const error = await settle(rejectionOf(searchYear(2024, call)));
    expect(error.data?.reason).toBe('deadline_exceeded');
    expect(nih.requests).toHaveLength(0);
  });

  it('still sends with 3,001 ms left', async () => {
    const call = await openCallWithTimeLeft(3001);
    nih.projects(projectRows(2));
    expect((await settle(searchYear(2024, call))).total).toBe(2);
  });

  it.each([2999, 0])('answers from the cache with %i ms left', async (leftMs) => {
    nih.projects(projectRows(2));
    await settle(searchYear(2024, openCall()));
    const call = await openCallWithTimeLeft(leftMs);
    expect((await settle(searchYear(2024, call))).total).toBe(2);
    expect(nih.requests).toHaveLength(1);
  });

  it('leaves the queue three seconds before the deadline', async () => {
    const call = await openCallWithTimeLeft(10_000);
    nih.projects(() => NEVER);
    // Four requests that never end hold every slot.
    for (const year of [2001, 2002, 2003, 2004]) {
      searchYear(year, openCall()).catch(() => {});
    }
    const failed = rejectionOf(searchYear(2024, call));
    expect(await timeTo(failed)).toBe(7000);
    const { code, data } = await failed;
    expect(code).toBe(JsonRpcErrorCode.RateLimited);
    expect(data?.reason).toBe('queue_full');
    expect(data?.retryAfter).toBeGreaterThan(0);
    expect(nih.requests.map(({ body }) => body.criteria.fiscal_years)).toEqual([
      [2001],
      [2002],
      [2003],
      [2004],
    ]);
  });

  it('refuses at once a call whose turn would come too late', async () => {
    initReporterService({ requestIntervalMs: 60_000 });
    nih.projects([]);
    await settle(searchYear(2001, openCall()));
    const failed = rejectionOf(searchYear(2024, openCall()));
    expect(await timeTo(failed)).toBe(0);
    expect((await failed).data).toEqual({ reason: 'queue_full', retryAfter: 60 });
    expect(nih.requests).toHaveLength(1);
  });

  it('does not retry into its last three seconds', async () => {
    const call = await openCallWithTimeLeft(3900);
    nih.projects(() => ({ status: 503 }));
    const error = await settle(rejectionOf(searchYear(2024, call)));
    expect(error.data?.reason).toBe('deadline_exceeded');
    expect(nih.requests).toHaveLength(1);
  });

  it('gives up at once when the wait before a retry is longer than the time left', async () => {
    const call = await openCallWithTimeLeft(3900);
    nih.projects(() => ({ delayMs: 3500, status: 503 }));
    const failed = rejectionOf(searchYear(2024, call));
    expect(await timeTo(failed)).toBe(3500);
    expect((await failed).data).toEqual({ reason: 'deadline_exceeded' });
    expect(nih.requests).toHaveLength(1);
  });
});

describe('cancellation', () => {
  /** Cancels a search `afterMs` in, and returns the error it ends with. */
  const cancelAfter = async (afterMs: number) => {
    const caller = new AbortController();
    const failed = rejectionOf(searchYear(2024, openCall(caller.signal)));
    await vi.advanceTimersByTimeAsync(afterMs);
    caller.abort();
    expect(await timeTo(failed)).toBe(0);
    return failed;
  };

  it('sends nothing for a caller who has already gone', async () => {
    nih.projects([]);
    const error = await settle(rejectionOf(searchYear(2024, openCall(AbortSignal.abort()))));
    expect(error.code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(isRetryable(error)).toBe(false);
    expect(nih.requests).toHaveLength(0);
  });

  it('takes back a request on the wire', async () => {
    nih.projects(() => NEVER);
    expect((await cancelAfter(4000)).code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(nih.requests.map(({ aborted }) => aborted)).toEqual([true]);
  });

  it('leaves the queue, and the next caller moves up', async () => {
    nih.projects([]);
    const before = searchYear(2001, openCall());
    const cancelled = cancelAfter(500);
    const after = searchYear(2003, openCall());
    expect((await cancelled).code).toBe(JsonRpcErrorCode.RequestCancelled);
    await settle(Promise.all([before, after]));
    expect(nih.requests.map(({ atMs, body }) => [atMs, body.criteria.fiscal_years])).toEqual([
      [0, [2001]],
      [1100, [2003]],
    ]);
  });

  it('ends the wait before a retry', async () => {
    nih.projects(() => ({ status: 503 }));
    expect((await cancelAfter(600)).code).toBe(JsonRpcErrorCode.RequestCancelled);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(nih.requests).toHaveLength(1);
  });

  it('is still a cancellation when no time was left either', async () => {
    const caller = new AbortController();
    const call = openCall(caller.signal);
    await vi.advanceTimersByTimeAsync(45_000);
    caller.abort();
    const error = await settle(rejectionOf(searchYear(2024, call)));
    expect(error.code).toBe(JsonRpcErrorCode.RequestCancelled);
  });
});

describe('shutdown', () => {
  it('cancels the requests on the wire and in the queue', async () => {
    nih.projects(() => NEVER);
    const failures = Promise.all(
      [2001, 2002].map((year) => rejectionOf(searchYear(year, openCall()))),
    );
    await vi.advanceTimersByTimeAsync(100);
    disposeReporterService();
    expect((await settle(failures)).map(({ code }) => code)).toEqual([
      JsonRpcErrorCode.RequestCancelled,
      JsonRpcErrorCode.RequestCancelled,
    ]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(nih.requests.map(({ aborted }) => aborted)).toEqual([true]);
  });

  it('leaves no service behind', () => {
    disposeReporterService();
    expect(() => getReporterService()).toThrow('initReporterService()');
  });

  it('forgets every answer when the service starts again', async () => {
    nih.projects([]);
    await settle(searchYear(2024, openCall()));
    initReporterService({ requestIntervalMs: 1100 });
    await settle(searchYear(2024, openCall()));
    expect(nih.requests).toHaveLength(2);
  });
});
