/**
 * @fileoverview How `ReporterService` names each upstream failure, which ones it retries, and what the errors
 * may say. The reasons a queue or a deadline raises are in `reporter-queue.test.ts` and
 * `reporter-deadline.test.ts`.
 * @module tests/services/reporter/reporter-errors.test
 */

import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { getReporterService, isRetryable } from '@/services/reporter/reporter-service.js';
import { projectRow, projectRows, publicationRows } from '../../fixtures/source-rows.js';
import { openCall } from '../../helpers/calls.js';
import { CLOCK_START, rejectionOf, settle, useFakeClock } from '../../helpers/fake-clock.js';
import { type NihReply, useFakeNih } from '../../helpers/fake-nih.js';

useFakeClock();
const nih = useFakeNih();

const FROM_THE_RESPONSE = 'WORDS-FROM-THE-RESPONSE';
const FROM_THE_REQUEST = 'WORDS-FROM-THE-REQUEST';

const search = () =>
  getReporterService().searchProjects(
    { criteria: { org_names: [FROM_THE_REQUEST] }, fields: ['ProjectTitle'], limit: 25 },
    openCall(),
  );

/** The error a search ends with when NIH gives this answer every time. */
const errorFrom = (reply: NihReply) => {
  nih.projects(() => reply);
  return settle(rejectionOf(search()));
};

const sentAt = () => nih.requests.map(({ atMs }) => atMs);

/** A body that breaks off after its first bytes. */
const brokenBody = (firstBytes: string) =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(firstBytes));
      controller.error(new TypeError('terminated'));
    },
  });

interface Failure {
  code: JsonRpcErrorCode;
  name: string;
  reason: string;
  reply: () => NihReply;
  retryable: boolean;
  /** Requests sent before giving up. */
  sent: number;
}

const unavailable = {
  code: JsonRpcErrorCode.ServiceUnavailable,
  reason: 'upstream_unavailable',
  retryable: true,
  sent: 3,
};
const unexpected = {
  code: JsonRpcErrorCode.SerializationError,
  reason: 'unexpected_response',
  retryable: false,
  sent: 1,
};
const rejected = {
  code: JsonRpcErrorCode.ValidationError,
  reason: 'upstream_rejected',
  retryable: false,
  sent: 1,
};
const refused = {
  code: JsonRpcErrorCode.RateLimited,
  reason: 'upstream_refused',
  retryable: true,
  sent: 1,
};

const withStatus = (status: number, headers: Record<string, string> = {}) => ({
  name: `HTTP ${status}${headers.Location ? ' with a new address' : ''}`,
  reply: () => ({ body: { message: FROM_THE_RESPONSE }, headers, status }),
});

const failures: Failure[] = [
  {
    ...unavailable,
    name: 'a maintenance page served as a 200',
    reply: () => ({ body: `<!DOCTYPE html><h1>${FROM_THE_RESPONSE}</h1>` }),
  },
  { ...unavailable, name: 'an empty 200', reply: () => ({ body: '' }) },
  {
    ...unavailable,
    name: 'a dropped connection',
    reply: () => ({ networkError: new TypeError('fetch failed') }),
  },
  {
    ...unavailable,
    name: 'a connection dropped partway through the body',
    reply: () => ({ body: brokenBody(`{"meta":{"total":1},"results":[{"${FROM_THE_RESPONSE}`) }),
  },
  { ...unavailable, ...withStatus(408) },
  { ...unavailable, ...withStatus(425) },
  { ...unavailable, ...withStatus(500) },
  { ...unavailable, ...withStatus(502) },
  { ...unavailable, ...withStatus(503) },
  { ...unavailable, ...withStatus(504) },
  {
    ...unexpected,
    name: 'truncated JSON',
    reply: () => ({
      body: `{"meta":{"total":1},"results":[{"project_title":"${FROM_THE_RESPONSE}`,
    }),
  },
  {
    ...unexpected,
    name: 'JSON with neither meta nor results',
    reply: () => ({ body: { status: FROM_THE_RESPONSE } }),
  },
  {
    ...unexpected,
    name: 'a JSON list',
    reply: () => ({ body: [FROM_THE_RESPONSE] }),
  },
  {
    ...unexpected,
    name: 'a total that is not a number',
    reply: () => ({ body: { meta: { total: FROM_THE_RESPONSE }, results: [] } }),
  },
  {
    ...unexpected,
    name: 'a row without its appl_id',
    reply: () => ({
      body: {
        meta: { total: 1 },
        results: [{ ...projectRow({ project_title: FROM_THE_RESPONSE }), appl_id: undefined }],
      },
    }),
  },
  {
    ...unexpected,
    name: 'a row without its fiscal year',
    reply: () => ({ body: { meta: { total: 1 }, results: [{ appl_id: 1, fiscal_year: null }] } }),
  },
  {
    ...unexpected,
    ...withStatus(301, { Location: 'https://api.reporter.nih.gov/v3/projects/search' }),
  },
  {
    ...unexpected,
    ...withStatus(302, { Location: 'https://reporter.nih.gov/maintenance' }),
  },
  { ...unexpected, ...withStatus(308, { Location: '/v3/projects/search' }) },
  { ...unexpected, ...withStatus(302) },
  { ...unexpected, ...withStatus(404) },
  { ...unexpected, ...withStatus(405) },
  { ...unexpected, ...withStatus(410) },
  { ...rejected, ...withStatus(400) },
  {
    ...rejected,
    name: 'a 400 whose body breaks off',
    reply: () => ({ body: brokenBody(FROM_THE_RESPONSE), status: 400 }),
  },
  { ...rejected, name: 'a 400 without a body', reply: () => ({ status: 400 }) },
  { ...rejected, ...withStatus(401) },
  { ...rejected, ...withStatus(413) },
  { ...rejected, ...withStatus(422) },
  { ...refused, ...withStatus(403) },
  { ...refused, ...withStatus(429) },
];

describe('upstream failures', () => {
  it.each(failures)(
    '$name is $reason after $sent sent, and quotes neither body',
    async ({ code, reason, reply, retryable, sent }) => {
      const error = await errorFrom(reply());
      expect(error).toBeInstanceOf(McpError);
      expect({ code: error.code, reason: error.data?.reason, sent: nih.requests.length }).toEqual({
        code,
        reason,
        sent,
      });
      expect(isRetryable(error)).toBe(retryable);
      const visible = `${error.message} ${JSON.stringify(error.data)}`;
      expect(visible).not.toContain(FROM_THE_RESPONSE);
      expect(visible).not.toContain(FROM_THE_REQUEST);
    },
  );
});

describe('a rejection', () => {
  it('passes on the reason NIH states', async () => {
    const error = await errorFrom({ status: 400, body: ['Invalid org name', 'Invalid state'] });
    expect(error.message).toBe(
      'NIH RePORTER rejected the request (HTTP 400): Invalid org name; Invalid state.',
    );
    expect(error.data).toEqual({
      reason: 'upstream_rejected',
      status: 400,
      stated_reasons: ['Invalid org name', 'Invalid state'],
    });
  });

  it.each([[[]], [[7]], [{ errors: ['Invalid org name'] }], ['["Invalid']])(
    'states none when the body is %j',
    async (body) => {
      const error = await errorFrom({ status: 400, body });
      expect(error.message).toBe('NIH RePORTER rejected the request (HTTP 400).');
      expect(error.data).toEqual({ reason: 'upstream_rejected', status: 400 });
    },
  );
});

describe('retries', () => {
  it('waits one second, then two, and stays 1,100 ms behind the last start', async () => {
    await errorFrom({ status: 503 });
    expect(sentAt()).toEqual([0, 1100, 3100]);
  });

  it.each([
    { failed: 1, times: [0, 1100] },
    { failed: 2, times: [0, 1100, 3100] },
  ])('returns the rows when NIH recovers after $failed failed', async ({ failed, times }) => {
    nih.projects(projectRows(2));
    nih.next(...Array.from({ length: failed }, () => ({ status: 500 })));
    const page = await settle(search());
    expect(page.rows.map(({ appl_id }) => appl_id)).toEqual([10_000_001, 10_000_002]);
    expect(sentAt()).toEqual(times);
  });

  it('recovers from a maintenance page', async () => {
    nih.projects(projectRows(1));
    nih.next({ body: '<html><body>Down for maintenance</body></html>' });
    expect((await settle(search())).total).toBe(1);
  });

  it('sends the same request each time', async () => {
    await errorFrom({ status: 500 });
    const [first, second, third] = nih.requests.map(({ body }) => body);
    expect(first?.criteria).toEqual({ org_names: [FROM_THE_REQUEST] });
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  it('gives a request 20 seconds before trying again', async () => {
    nih.projects(projectRows(1));
    nih.next({ delayMs: Number.POSITIVE_INFINITY });
    expect((await settle(search())).total).toBe(1);
    expect(sentAt()).toEqual([0, 21_000]);
    expect(nih.requests[0]?.aborted).toBe(true);
  });
});

describe('refusals', () => {
  it.each([
    { name: 'a 403', reply: { status: 403 }, retryAfter: 60 },
    { name: 'a 429 without Retry-After', reply: { status: 429 }, retryAfter: 60 },
    {
      name: 'a 429 with a Retry-After under a minute',
      reply: { headers: { 'Retry-After': '5' }, status: 429 },
      retryAfter: 60,
    },
    {
      name: 'a 429 with a Retry-After of five minutes',
      reply: { headers: { 'Retry-After': '300' }, status: 429 },
      retryAfter: 300,
    },
    {
      name: 'a 429 with a Retry-After date two minutes away',
      reply: {
        headers: { 'Retry-After': new Date(CLOCK_START + 120_000).toUTCString() },
        status: 429,
      },
      retryAfter: 120,
    },
    {
      name: 'a 429 with a Retry-After past the 15-minute limit',
      reply: { headers: { 'Retry-After': '7200' }, status: 429 },
      retryAfter: 900,
    },
  ])('$name asks for $retryAfter seconds', async ({ reply, retryAfter }) => {
    const error = await errorFrom(reply);
    expect(error.data).toMatchObject({ reason: 'upstream_refused', retryAfter });
  });
});

describe('an offset past the last row', () => {
  it('is an empty page of projects with the real total, not an error', async () => {
    nih.projects(projectRows(424));
    const page = await getReporterService().searchProjects(
      { criteria: {}, fields: [], limit: 25, offset: 900 },
      openCall(),
    );
    expect(page).toEqual({ rows: [], searchUrl: null, total: 424 });
    expect(nih.requests).toHaveLength(1);
  });

  it('is an empty page of links with the real total, not an error', async () => {
    nih.publications(publicationRows(12));
    const page = await getReporterService().searchPublications(
      { criteria: { core_project_nums: ['R01CA900001'] }, limit: 25, offset: 13 },
      openCall(),
    );
    expect(page).toEqual({ links: [], total: 12 });
  });

  it('is an ordinary empty page when it equals the total', async () => {
    nih.projects(projectRows(3));
    const page = await getReporterService().searchProjects(
      { criteria: {}, fields: [], limit: 25, offset: 3 },
      openCall(),
    );
    expect(page).toMatchObject({ rows: [], total: 3 });
  });
});
