/**
 * @fileoverview Reads that span pages: where each request starts, which rows come back, where a read stops,
 * and how it recovers when the set changes under it.
 * @module tests/services/reporter/read-all-projects.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it, vi } from 'vitest';
import type { CallBudget } from '@/services/reporter/call-budget.js';
import {
  getReporterService,
  type ProjectRead,
  type ProjectReadRequest,
} from '@/services/reporter/reporter-service.js';
import { projectRows } from '../../fixtures/source-rows.js';
import { openCall, openCallWithTimeLeft } from '../../helpers/calls.js';
import { rejectionOf, settle, useFakeClock } from '../../helpers/fake-clock.js';
import { type NihRequest, pageOf, useFakeNih } from '../../helpers/fake-nih.js';

useFakeClock();
const nih = useFakeNih();

const CRITERIA = { agencies: ['NCI'], fiscal_years: [2024] };

const readAll = (overrides: Partial<ProjectReadRequest> = {}, call: CallBudget = openCall()) =>
  getReporterService().readAllProjects(
    { criteria: CRITERIA, fields: ['AwardAmount'], maxPages: 10, ...overrides },
    call,
  );

/** Puts one page of the ascending read in the cache. */
const cachePage = (offset: number) =>
  settle(
    getReporterService().searchProjects(
      {
        criteria: CRITERIA,
        fields: ['AwardAmount'],
        limit: 500,
        offset,
        sort: { field: 'appl_id', order: 'asc' },
      },
      openCall(),
    ),
  );

const offsets = () => nih.requests.map(({ body }) => body.offset);
const ids = ({ rows }: ProjectRead) => rows.map(({ appl_id }) => appl_id);

/** Whole numbers from `first` to `last`, in either direction. */
const range = (first: number, last: number) => {
  const step = first <= last ? 1 : -1;
  return Array.from({ length: Math.abs(last - first) + 1 }, (_, index) => first + index * step);
};

describe('a whole set', () => {
  it('takes one request when one page holds it', async () => {
    nih.projects(projectRows(3));
    expect(await settle(readAll())).toEqual({
      complete: true,
      restarted: false,
      rows: [
        { appl_id: 10_000_001, award_amount: 450_000, fiscal_year: 2024 },
        { appl_id: 10_000_002, award_amount: 450_000, fiscal_year: 2024 },
        { appl_id: 10_000_003, award_amount: 450_000, fiscal_year: 2024 },
      ],
      stoppedBy: null,
      total: 3,
    });
    expect(nih.requests.map(({ body }) => body)).toEqual([
      expect.objectContaining({
        criteria: CRITERIA,
        limit: 500,
        offset: 0,
        sort_field: 'appl_id',
        sort_order: 'asc',
      }),
    ]);
  });

  it('is complete when nothing matches', async () => {
    nih.projects([]);
    expect(await settle(readAll())).toMatchObject({ complete: true, rows: [], total: 0 });
    expect(offsets()).toEqual([0]);
  });

  it.each([
    { count: 500, sent: [0] },
    { count: 501, sent: [0, 500] },
    { count: 1000, sent: [0, 500] },
    { count: 1200, sent: [0, 500, 1000] },
  ])('of $count rows reads each once, oldest application first', async ({ count, sent }) => {
    nih.projects(projectRows(count));
    const read = await settle(readAll());
    expect(ids(read)).toEqual(range(10_000_001, 10_000_000 + count));
    expect(read).toMatchObject({ complete: true, stoppedBy: null, total: count });
    expect(offsets()).toEqual(sent);
  });

  it('reads newest application first when asked', async () => {
    nih.projects(projectRows(1200));
    const read = await settle(readAll({ order: 'desc' }));
    expect(ids(read)).toEqual(range(10_001_200, 10_000_001));
    expect(nih.requests.map(({ body }) => [body.offset, body.sort_order])).toEqual([
      [0, 'desc'],
      [500, 'desc'],
      [1000, 'desc'],
    ]);
  });

  it('carries on from a page NIH cut short', async () => {
    nih.projects((request) => {
      const { body, ...page } = pageOf(projectRows(700), request);
      const { meta, results } = body as { meta: unknown; results: unknown[] };
      return { ...page, body: { meta, results: results.slice(0, 300) } };
    });
    const read = await settle(readAll());
    expect(ids(read)).toEqual(range(10_000_001, 10_000_700));
    expect(offsets()).toEqual([0, 300, 600]);
  });

  it('sends its pages one after another', async () => {
    nih.projects((request) => ({ ...pageOf(projectRows(1200), request), delayMs: 2000 }));
    await settle(readAll());
    expect(nih.requests.map(({ atMs }) => atMs)).toEqual([0, 2000, 4000]);
  });
});

describe('where a read stops', () => {
  it('stops after maxPages, incomplete', async () => {
    nih.projects(projectRows(1200));
    const read = await settle(readAll({ maxPages: 2 }));
    expect(ids(read)).toEqual(range(10_000_001, 10_001_000));
    expect(read).toMatchObject({
      complete: false,
      restarted: false,
      stoppedBy: null,
      total: 1200,
    });
    expect(offsets()).toEqual([0, 500]);
  });

  it('is complete when the last page allowed is the last page', async () => {
    nih.projects(projectRows(1000));
    expect(await settle(readAll({ maxPages: 2 }))).toMatchObject({ complete: true, total: 1000 });
  });

  it('stops after one page when more rows match than maxTotal', async () => {
    nih.projects(projectRows(1201));
    const read = await settle(readAll({ maxTotal: 1200 }));
    expect(ids(read)).toEqual(range(10_000_001, 10_000_500));
    expect(read).toMatchObject({ complete: false, stoppedBy: null, total: 1201 });
    expect(offsets()).toEqual([0]);
  });

  it('reads all of a set exactly as large as maxTotal', async () => {
    nih.projects(projectRows(1200));
    expect(await settle(readAll({ maxTotal: 1200 }))).toMatchObject({ complete: true });
    expect(offsets()).toEqual([0, 500, 1000]);
  });

  it('stops at the 15,000 rows NIH lets anyone reach', async () => {
    nih.projects(projectRows(15_400));
    const resume = { lastApplId: 10_014_500, rowsRead: 14_500, total: 15_400 };
    const read = await settle(readAll({ resume }));
    expect(ids(read)).toEqual(range(10_014_501, 10_015_000));
    expect(read).toMatchObject({
      complete: false,
      restarted: false,
      stoppedBy: null,
      total: 15_400,
    });
    expect(nih.requests.map(({ body }) => [body.offset, body.limit])).toEqual([
      [14_499, 500],
      [14_999, 1],
    ]);
  });
});

describe('a page that fails', () => {
  /** Serves the first page of 1,200 rows, and `reply` for every page after it. */
  const failAfterFirst = (reply: { status: number }) =>
    nih.projects((request) =>
      request.body.offset === 0 ? pageOf(projectRows(1200), request) : reply,
    );

  it.each([
    { reason: 'upstream_unavailable', sent: [0, 500, 500, 500], status: 503 },
    { reason: 'upstream_refused', sent: [0, 500], status: 403 },
  ])('after the first keeps the rows read so far: $reason', async ({ reason, sent, status }) => {
    failAfterFirst({ status });
    const read = await settle(readAll());
    expect(ids(read)).toEqual(range(10_000_001, 10_000_500));
    expect(read).toMatchObject({ complete: false, restarted: false, total: 1200 });
    expect(read.stoppedBy?.data?.reason).toBe(reason);
    expect(offsets()).toEqual(sent);
  });

  it('for lack of time keeps the rows read so far', async () => {
    const call = await openCallWithTimeLeft(5000);
    nih.projects((request) => ({ ...pageOf(projectRows(1200), request), delayMs: 2500 }));
    const read = await settle(readAll({}, call));
    expect(ids(read)).toEqual(range(10_000_001, 10_000_500));
    expect(read.stoppedBy?.data?.reason).toBe('deadline_exceeded');
    expect(offsets()).toEqual([0]);
  });

  it('for good ends the read with its error', async () => {
    failAfterFirst({ status: 404 });
    const error = await settle(rejectionOf(readAll()));
    expect(error.data?.reason).toBe('unexpected_response');
  });

  it('at the start ends the read with its error', async () => {
    nih.projects(() => ({ status: 503 }));
    const error = await settle(rejectionOf(readAll()));
    expect(error.data?.reason).toBe('upstream_unavailable');
    expect(offsets()).toEqual([0, 0, 0]);
  });

  it('because the caller cancelled is a cancellation, whatever was read', async () => {
    const caller = new AbortController();
    nih.projects((request) => ({ ...pageOf(projectRows(1200), request), delayMs: 2000 }));
    const failed = rejectionOf(readAll({}, openCall(caller.signal)));
    await vi.advanceTimersByTimeAsync(3000);
    caller.abort();
    expect((await settle(failed)).code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(offsets()).toEqual([0, 500]);
  });
});

describe('resuming', () => {
  const RESUME = { lastApplId: 10_001_000, rowsRead: 1000, total: 1200 };

  it('asks for its last row again and returns only what follows it', async () => {
    nih.projects(projectRows(1200));
    const read = await settle(readAll({ resume: RESUME }));
    expect(ids(read)).toEqual(range(10_001_001, 10_001_200));
    expect(read).toMatchObject({
      complete: true,
      restarted: false,
      stoppedBy: null,
      total: 1200,
    });
    expect(offsets()).toEqual([999]);
  });

  it('reads several more pages without a gap or a repeat', async () => {
    nih.projects(projectRows(1600));
    const resume = { lastApplId: 10_000_500, rowsRead: 500, total: 1600 };
    const read = await settle(readAll({ resume }));
    expect(ids(read)).toEqual(range(10_000_501, 10_001_600));
    expect(offsets()).toEqual([499, 999, 1499]);
  });

  it('resumes a read that ran newest first', async () => {
    nih.projects(projectRows(1200));
    const resume = { lastApplId: 10_000_201, rowsRead: 1000, total: 1200 };
    const read = await settle(readAll({ order: 'desc', resume }));
    expect(ids(read)).toEqual(range(10_000_200, 10_000_001));
    expect(read.restarted).toBe(false);
  });

  it('is complete, with nothing new, when every row had been read', async () => {
    nih.projects(projectRows(1200));
    const resume = { lastApplId: 10_001_200, rowsRead: 1200, total: 1200 };
    expect(await settle(readAll({ resume }))).toMatchObject({
      complete: true,
      restarted: false,
      rows: [],
      total: 1200,
    });
    expect(offsets()).toEqual([1199]);
  });

  it('starts over when the total has changed', async () => {
    nih.projects(projectRows(1201));
    const read = await settle(readAll({ resume: RESUME }));
    expect(ids(read)).toEqual(range(10_000_001, 10_001_201));
    expect(read).toMatchObject({ complete: true, restarted: true, total: 1201 });
    expect(offsets()).toEqual([999, 999, 0, 500, 1000]);
  });

  it('starts over when another row stands where it stopped', async () => {
    // One award left the front of the set and another joined its end, so the total is the same.
    nih.projects(projectRows(1201).slice(1));
    const read = await settle(readAll({ resume: RESUME }));
    expect(ids(read)).toEqual(range(10_000_002, 10_001_201));
    expect(read).toMatchObject({ complete: true, restarted: true, total: 1200 });
    expect(offsets()).toEqual([999, 999, 0, 500, 1000]);
  });

  it('starts over when the set now ends before the place it stopped', async () => {
    nih.projects(projectRows(800));
    const read = await settle(readAll({ resume: RESUME }));
    expect(ids(read)).toEqual(range(10_000_001, 10_000_800));
    expect(read).toMatchObject({ complete: true, restarted: true, total: 800 });
    expect(offsets()).toEqual([999, 999, 0, 500]);
  });

  it('starts over past the cache, with as many pages as it was given', async () => {
    nih.projects(projectRows(1200));
    await cachePage(0);
    nih.projects(projectRows(1201));
    const read = await settle(readAll({ maxPages: 1, resume: RESUME }));
    expect(ids(read)).toEqual(range(10_000_001, 10_000_500));
    expect(read).toMatchObject({ complete: false, restarted: true, total: 1201 });
    expect(offsets()).toEqual([0, 999, 999, 0]);
  });
});

describe('pages from before and after a refresh', () => {
  it('heals with one request when a later page was stale', async () => {
    nih.projects(projectRows(800));
    await cachePage(500);
    nih.projects(projectRows(900));
    const read = await settle(readAll());
    expect(ids(read)).toEqual(range(10_000_001, 10_000_900));
    expect(read).toMatchObject({ complete: true, restarted: false, total: 900 });
    expect(offsets()).toEqual([500, 0, 500]);
  });

  it('reads again from the start, past the cache, when the first page was stale', async () => {
    nih.projects(projectRows(800));
    await cachePage(0);
    nih.projects(projectRows(900));
    const read = await settle(readAll());
    expect(ids(read)).toEqual(range(10_000_001, 10_000_900));
    expect(read).toMatchObject({ complete: true, restarted: false, total: 900 });
    expect(offsets()).toEqual([0, 500, 500, 0, 500]);
  });

  it('leaves the fresh pages in the cache for the next read', async () => {
    nih.projects(projectRows(800));
    await cachePage(0);
    nih.projects(projectRows(900));
    await settle(readAll());
    const sent = nih.requests.length;
    expect(await settle(readAll())).toMatchObject({ complete: true, total: 900 });
    expect(nih.requests).toHaveLength(sent);
  });

  it.each([
    {
      name: 'repeats the last row of the page before',
      wrong: (request: NihRequest) =>
        pageOf(projectRows(900), {
          ...request,
          body: { ...request.body, offset: request.body.offset - 1 },
        }),
    },
    {
      name: 'is empty before the set has ended',
      wrong: () => ({ body: { meta: { total: 900 }, results: [] } }),
    },
    {
      name: 'reports another total',
      wrong: (request: NihRequest) => pageOf(projectRows(901), request),
    },
  ])('asks again for a page that $name', async ({ wrong }) => {
    let answered = false;
    nih.projects((request) => {
      if (request.body.offset === 0 || answered) return pageOf(projectRows(900), request);
      answered = true;
      return wrong(request);
    });
    const read = await settle(readAll());
    expect(ids(read)).toEqual(range(10_000_001, 10_000_900));
    expect(read.complete).toBe(true);
    expect(offsets()).toEqual([0, 500, 500]);
  });

  it('gives up when the set changes through the second read as well', async () => {
    let size = 900;
    nih.projects((request) => pageOf(projectRows(size++), request));
    const error = await settle(rejectionOf(readAll()));
    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(error.data?.reason).toBe('upstream_unavailable');
    expect(offsets()).toEqual([0, 500, 500, 0, 500]);
  });
});
