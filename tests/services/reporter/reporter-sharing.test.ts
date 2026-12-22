/**
 * @fileoverview When one request to NIH answers several callers: at the same moment by sharing, and within
 * the hour from the cache.
 * @module tests/services/reporter/reporter-sharing.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it, vi } from 'vitest';
import type { CallBudget } from '@/services/reporter/call-budget.js';
import {
  getReporterService,
  type ProjectSearchRequest,
} from '@/services/reporter/reporter-service.js';
import { projectRow, projectRows } from '../../fixtures/source-rows.js';
import { openCall, openCallWithTimeLeft } from '../../helpers/calls.js';
import { rejectionOf, settle, useFakeClock } from '../../helpers/fake-clock.js';
import { type NihRequest, pageOf, useFakeNih } from '../../helpers/fake-nih.js';

useFakeClock();
const nih = useFakeNih();

const search = (call: CallBudget = openCall(), overrides: Partial<ProjectSearchRequest> = {}) =>
  getReporterService().searchProjects(
    {
      criteria: { activity_codes: ['R01', 'R21'], agencies: ['NCI', 'NIA'] },
      fields: ['Organization', 'ProjectTitle'],
      limit: 25,
      ...overrides,
    },
    call,
  );

/** Serves three rows, taking `delayMs` over it. */
const threeRowsAfter = (delayMs: number) => (request: NihRequest) => ({
  ...pageOf(projectRows(3), request),
  delayMs,
});

/** The search above with every key and list in another order. */
const REORDERED: Partial<ProjectSearchRequest> = {
  criteria: { agencies: ['NIA', 'NCI'], activity_codes: ['R21', 'R01', 'R21'] },
  fields: ['ProjectTitle', 'Organization', 'ApplId'],
};

describe('identical requests in flight', () => {
  it('send one request between them', async () => {
    nih.projects(threeRowsAfter(500));
    const pages = await settle(Promise.all([search(), search(), search(openCall(), REORDERED)]));
    expect(pages.map(({ total }) => total)).toEqual([3, 3, 3]);
    expect(nih.requests).toHaveLength(1);
  });

  it('share a failure too', async () => {
    nih.projects(() => ({ delayMs: 500, status: 404 }));
    const errors = await settle(Promise.all([rejectionOf(search()), rejectionOf(search())]));
    expect(errors.map(({ data }) => data?.reason)).toEqual([
      'unexpected_response',
      'unexpected_response',
    ]);
    expect(nih.requests).toHaveLength(1);
  });

  it.each([
    { leaves: 'the caller who started it', cancelled: 0 },
    { leaves: 'the caller who joined it', cancelled: 1 },
  ])('outlive $leaves', async ({ cancelled }) => {
    nih.projects(threeRowsAfter(2000));
    const callers = [new AbortController(), new AbortController()];
    const outcomes = Promise.allSettled(callers.map(({ signal }) => search(openCall(signal))));
    await vi.advanceTimersByTimeAsync(1000);
    callers[cancelled]?.abort();

    const results = await settle(outcomes);
    expect(results[cancelled]).toMatchObject({
      reason: { code: JsonRpcErrorCode.RequestCancelled },
      status: 'rejected',
    });
    expect(results[1 - cancelled]).toMatchObject({ status: 'fulfilled', value: { total: 3 } });
    expect(nih.requests.map(({ aborted }) => aborted)).toEqual([false]);
  });

  it('are taken back when the last caller leaves', async () => {
    nih.projects(threeRowsAfter(2000));
    const callers = [new AbortController(), new AbortController()];
    const outcomes = Promise.allSettled(callers.map(({ signal }) => search(openCall(signal))));
    await vi.advanceTimersByTimeAsync(500);
    callers[0]?.abort();
    await vi.advanceTimersByTimeAsync(500);
    expect(nih.requests.map(({ aborted }) => aborted)).toEqual([false]);
    callers[1]?.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(nih.requests.map(({ aborted }) => aborted)).toEqual([true]);
    expect((await settle(outcomes)).map(({ status }) => status)).toEqual(['rejected', 'rejected']);
  });

  it('are not joined once they have been taken back', async () => {
    nih.projects(threeRowsAfter(2000));
    const caller = new AbortController();
    const cancelled = rejectionOf(search(openCall(caller.signal)));
    await vi.advanceTimersByTimeAsync(500);
    caller.abort();
    expect((await settle(cancelled)).code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect((await settle(search())).total).toBe(3);
    expect(nih.requests.map(({ aborted }) => aborted)).toEqual([true, false]);
  });

  it('are sent again, once, for the callers with time left when the starter runs out', async () => {
    const starter = await openCallWithTimeLeft(5000);
    nih.projects(threeRowsAfter(100));
    nih.next({ delayMs: Number.POSITIVE_INFINITY });
    const [failed, ...pages] = await settle(
      Promise.all([rejectionOf(search(starter)), search(), search()]),
    );
    expect(failed.data?.reason).toBe('deadline_exceeded');
    expect(pages.map(({ total }) => total)).toEqual([3, 3]);
    expect(nih.requests.map(({ aborted, atMs }) => [aborted, atMs])).toEqual([
      [true, 40_000],
      [false, 45_000],
    ]);
  });

  it('are sent again when the starter cancelled and the time it had left then ran out', async () => {
    const caller = new AbortController();
    const starter = openCall(caller.signal);
    await vi.advanceTimersByTimeAsync(40_000);
    nih.projects(threeRowsAfter(100));
    nih.next({ delayMs: Number.POSITIVE_INFINITY });
    const cancelled = rejectionOf(search(starter));
    const page = search();
    await vi.advanceTimersByTimeAsync(1000);
    caller.abort();
    expect((await settle(cancelled)).code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect((await settle(page)).total).toBe(3);
    expect(nih.requests.map(({ atMs }) => atMs)).toEqual([40_000, 45_000]);
  });

  it('are sent for a caller with time to wait when the starter has none', async () => {
    const starter = await openCallWithTimeLeft(3500);
    nih.projects(threeRowsAfter(0));
    const other = search(openCall(), { limit: 1 });
    // Its turn comes in 1,100 ms, and it can wait 500.
    const [failed, page] = await settle(Promise.all([rejectionOf(search(starter)), search()]));
    await settle(other);
    expect(failed.data?.reason).toBe('queue_full');
    expect(page.total).toBe(3);
    expect(nih.requests).toHaveLength(2);
  });
});

describe('answers within the hour', () => {
  it('come from the cache, whatever the order of keys and lists', async () => {
    nih.projects(threeRowsAfter(0));
    const first = await settle(search());
    expect(await settle(search(openCall(), REORDERED))).toEqual(first);
    expect(nih.requests).toHaveLength(1);
  });

  it.each<[string, Partial<ProjectSearchRequest>]>([
    ['criteria', { criteria: { activity_codes: ['R01', 'R21'], agencies: ['NCI'] } }],
    ['fields', { fields: ['Organization'] }],
    ['page', { offset: 1 }],
    ['page size', { limit: 24 }],
    ['sort', { sort: { field: 'fiscal_year', order: 'desc' } }],
  ])('are not used for another %s', async (_, overrides) => {
    nih.projects(threeRowsAfter(0));
    await settle(search());
    await settle(search(openCall(), overrides));
    expect(nih.requests).toHaveLength(2);
  });

  it('expire after an hour', async () => {
    nih.projects(threeRowsAfter(0));
    await settle(search());
    await vi.advanceTimersByTimeAsync(3_599_999);
    await settle(search());
    expect(nih.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle(search());
    expect(nih.requests).toHaveLength(2);
  });

  it('are skipped and replaced by a fresh request', async () => {
    nih.projects([projectRow({ project_title: 'Before the refresh' })]);
    await settle(search());
    nih.projects([projectRow({ project_title: 'After the refresh' })]);
    const titleFrom = async (fresh: boolean) =>
      (await settle(search(openCall(), { fresh }))).rows[0]?.project_title;

    expect(await titleFrom(false)).toBe('Before the refresh');
    expect(await titleFrom(true)).toBe('After the refresh');
    expect(await titleFrom(false)).toBe('After the refresh');
    expect(nih.requests).toHaveLength(2);
  });

  it('never include an error', async () => {
    nih.projects(threeRowsAfter(0));
    nih.next({ body: { message: 'Not a valid request.' }, status: 400 });
    await settle(rejectionOf(search()));
    expect((await settle(search())).total).toBe(3);
    expect(nih.requests).toHaveLength(2);
  });

  it('include an empty page', async () => {
    nih.projects([]);
    await settle(search());
    expect((await settle(search())).rows).toEqual([]);
    expect(nih.requests).toHaveLength(1);
  });

  it('include the empty page past the last row', async () => {
    nih.projects(threeRowsAfter(0));
    await settle(search(openCall(), { offset: 900 }));
    expect(await settle(search(openCall(), { offset: 900 }))).toMatchObject({ rows: [], total: 3 });
    expect(nih.requests).toHaveLength(1);
  });

  it.each([
    { source: 'the cache', together: false },
    { source: 'a shared request', together: true },
  ])('from $source are a copy of the caller’s own', async ({ together }) => {
    nih.projects(threeRowsAfter(100));
    const [mine, theirs] = together
      ? await settle(Promise.all([search(), search()]))
      : [await settle(search()), undefined];

    const [row] = mine.rows;
    if (!row?.organization) throw new Error('The default row has an organization.');
    row.project_title = 'Changed';
    row.organization.org_name = 'CHANGED';
    mine.rows.length = 1;

    const other = theirs ?? (await settle(search()));
    expect(other.rows).toHaveLength(3);
    expect(other.rows[0]).toMatchObject({
      organization: { org_name: 'NORTH LAKEHOLLOW STATE UNIVERSITY' },
      project_title: 'An invented study of invented rows',
    });
    expect(nih.requests).toHaveLength(1);
  });
});
