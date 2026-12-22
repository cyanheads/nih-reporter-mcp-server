/**
 * @fileoverview The one queue every request waits in: its pace, its order, its limit, and how a refusal from
 * NIH closes it.
 * @module tests/services/reporter/reporter-queue.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it, vi } from 'vitest';
import type { CallBudget } from '@/services/reporter/call-budget.js';
import { getReporterService, isRetryable } from '@/services/reporter/reporter-service.js';
import { projectRows } from '../../fixtures/source-rows.js';
import { openCall, openCallsWithDeadline } from '../../helpers/calls.js';
import { rejectionOf, settle, useFakeClock } from '../../helpers/fake-clock.js';
import { useFakeNih } from '../../helpers/fake-nih.js';

useFakeClock();
const nih = useFakeNih();

/** A search unlike any with another year, so that nothing is shared or cached. */
const searchYear = (year: number, call: CallBudget = openCall()) =>
  getReporterService().searchProjects(
    { criteria: { fiscal_years: [year] }, fields: [], limit: 25 },
    call,
  );

const readAll = (agency: string) =>
  getReporterService().readAllProjects(
    { criteria: { agencies: [agency] }, fields: [], maxPages: 5 },
    openCall(),
  );

const years = (count: number) => Array.from({ length: count }, (_, index) => 1990 + index);
const sentAt = () => nih.requests.map(({ atMs }) => atMs);

describe('pace', () => {
  it('starts requests 1,100 ms apart, in the order they came', async () => {
    nih.projects([]);
    await settle(Promise.all([2001, 2002, 2003].map((year) => searchYear(year))));
    expect(sentAt()).toEqual([0, 1100, 2200]);
    expect(nih.requests.map(({ body }) => body.criteria.fiscal_years)).toEqual([
      [2001],
      [2002],
      [2003],
    ]);
  });

  it('counts the gap from start to start, however slow the answers', async () => {
    nih.projects(() => ({ body: { meta: { total: 0 }, results: [] }, delayMs: 3000 }));
    await settle(Promise.all([2001, 2002, 2003].map((year) => searchYear(year))));
    expect(sentAt()).toEqual([0, 1100, 2200]);
  });

  it('sends at once when the last request is long past', async () => {
    nih.projects([]);
    await settle(searchYear(2001));
    await vi.advanceTimersByTimeAsync(5000);
    await settle(searchYear(2002));
    expect(sentAt()).toEqual([0, 5000]);
  });

  it.each([
    { configured: undefined, times: [0, 1100] },
    { configured: '5000', times: [0, 5000] },
  ])('is set by NIHREPORTER_REQUEST_INTERVAL_MS=$configured', async ({ configured, times }) => {
    vi.stubEnv('NIHREPORTER_REQUEST_INTERVAL_MS', configured);
    // The settings are read once per module instance.
    vi.resetModules();
    const server = await import('@/services/reporter/reporter-service.js');
    server.initReporterService();
    vi.unstubAllEnvs();
    try {
      nih.projects([]);
      const searches = [2001, 2002].map((year) =>
        server
          .getReporterService()
          .searchProjects(
            { criteria: { fiscal_years: [year] }, fields: [], limit: 25 },
            openCall(),
          ),
      );
      await settle(Promise.all(searches));
      expect(sentAt()).toEqual(times);
    } finally {
      server.disposeReporterService();
    }
  });

  it('has four requests out at most', async () => {
    nih.projects(() => ({ body: { meta: { total: 0 }, results: [] }, delayMs: 10_000 }));
    await settle(Promise.all(years(5).map((year) => searchYear(year))));
    expect(sentAt()).toEqual([0, 1100, 2200, 3300, 10_000]);
  });

  it('takes turns between two callers reading many pages', async () => {
    nih.projects(projectRows(1200));
    await settle(Promise.all([readAll('NCI'), readAll('NIA')]));
    expect(
      nih.requests.map(({ atMs, body }) => [atMs, body.criteria.agencies, body.offset]),
    ).toEqual([
      [0, ['NCI'], 0],
      [1100, ['NIA'], 0],
      [2200, ['NCI'], 500],
      [3300, ['NIA'], 500],
      [4400, ['NCI'], 1000],
      [5500, ['NIA'], 1000],
    ]);
  });
});

describe('limit', () => {
  it('turns away the 31st waiter and serves the other 30', async () => {
    nih.projects([]);
    const accepted = Promise.all(years(31).map((year) => searchYear(year)));
    const error = await settle(rejectionOf(searchYear(2024)));

    expect(error.code).toBe(JsonRpcErrorCode.RateLimited);
    // Thirty-one slots have to pass before a new caller's: 34.1 seconds.
    expect(error.data).toEqual({ reason: 'queue_full', retryAfter: 35 });
    expect(isRetryable(error)).toBe(true);
    expect(nih.requests).toHaveLength(1);

    await settle(accepted);
    expect(nih.requests).toHaveLength(31);
    expect(nih.requests.at(-1)?.atMs).toBe(33_000);
  });

  it('has room again once a waiter has gone', async () => {
    nih.projects([]);
    const accepted = Promise.all(years(31).map((year) => searchYear(year)));
    await vi.advanceTimersByTimeAsync(1100);
    await settle(Promise.all([accepted, searchYear(2024)]));
    expect(nih.requests).toHaveLength(32);
  });
});

describe('refusal', () => {
  const REFUSED = { reason: 'upstream_refused', retryAfter: 60 };

  it.each([45_000, 300_000])(
    'turns away everyone already queued, with %i ms to answer in',
    async (deadlineMs) => {
      const open = await openCallsWithDeadline(deadlineMs);
      nih.projects(() => ({ delayMs: 200, status: 403 }));
      const errors = await settle(
        Promise.all(years(4).map((year) => rejectionOf(searchYear(year, open())))),
      );
      expect(errors.map(({ data }) => data)).toEqual([REFUSED, REFUSED, REFUSED, REFUSED]);
      expect(sentAt()).toEqual([0]);
    },
  );

  it('refuses new callers at once until the minute is over, then sends again', async () => {
    nih.projects([]);
    nih.next({ status: 403 });
    await settle(rejectionOf(searchYear(2001)));

    const refusedNow = async () => (await settle(rejectionOf(searchYear(2002)))).data;
    expect(await refusedNow()).toEqual(REFUSED);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await refusedNow()).toEqual({ reason: 'upstream_refused', retryAfter: 30 });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(await refusedNow()).toEqual({ reason: 'upstream_refused', retryAfter: 1 });
    expect(sentAt()).toEqual([0]);

    await vi.advanceTimersByTimeAsync(1);
    expect((await settle(searchYear(2002))).total).toBe(0);
    expect(sentAt()).toEqual([0, 60_000]);
  });

  it('still answers from the cache', async () => {
    nih.projects(projectRows(3));
    await settle(searchYear(2001));
    nih.next({ status: 429 });
    await settle(rejectionOf(searchYear(2002)));
    expect((await settle(searchYear(2001))).total).toBe(3);
    expect(nih.requests).toHaveLength(2);
  });

  it('stops a call that was waiting to retry', async () => {
    nih.projects([]);
    nih.next({ delayMs: 900, status: 500 }, { status: 403 });
    const errors = await settle(
      Promise.all([rejectionOf(searchYear(2001)), rejectionOf(searchYear(2002))]),
    );
    expect(errors.map(({ data }) => data?.reason)).toEqual([
      'upstream_refused',
      'upstream_refused',
    ]);
    expect(sentAt()).toEqual([0, 1100]);
  });

  it('doubles its wait up to 15 minutes, and starts over after a success', async () => {
    nih.projects([]);
    const refuse = async (year: number) => {
      nih.next({ status: 403 });
      const { data } = await settle(rejectionOf(searchYear(year)));
      const seconds = Number(data?.retryAfter);
      await vi.advanceTimersByTimeAsync(seconds * 1000);
      return seconds;
    };

    const waits: number[] = [];
    for (const year of years(6)) waits.push(await refuse(year));
    expect(waits).toEqual([60, 120, 240, 480, 900, 900]);

    await settle(searchYear(2020));
    await vi.advanceTimersByTimeAsync(1100);
    expect(await refuse(2021)).toBe(60);
  });
});
