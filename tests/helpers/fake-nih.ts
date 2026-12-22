/**
 * @fileoverview A stand-in for the NIH RePORTER API at `globalThis.fetch`. It serves a set of rows the way
 * the live API pages, sorts, and trims them, and any request it doesn't know fails the test.
 * @module tests/helpers/fake-nih
 */

import { createFetchMock } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach } from 'vitest';
import {
  disposeReporterService,
  initReporterService,
} from '@/services/reporter/reporter-service.js';
import type { SourceProject, SourcePublication } from '../fixtures/source-rows.js';

const ORIGIN = 'https://api.reporter.nih.gov';

type Endpoint = 'projects' | 'publications';

/** The last offset each endpoint accepts. */
const LAST_OFFSET: Record<Endpoint, number> = { projects: 14_999, publications: 9999 };

export interface NihRequestBody {
  criteria: Record<string, unknown>;
  include_fields?: string[];
  limit: number;
  offset: number;
  sort_field?: string;
  sort_order?: string;
}

export interface NihRequest {
  /** True once the caller has aborted it. */
  aborted: boolean;
  /** Milliseconds from the start of the test to the moment it was sent. */
  atMs: number;
  body: NihRequestBody;
  headers: Headers;
  method: string;
  url: string;
}

/** One answer. An empty one is a 200 without a body. */
export interface NihReply {
  /** Sent as it is when a string or a stream, and as JSON otherwise. */
  body?: unknown;
  /** How long the answer takes. `Infinity` never answers. */
  delayMs?: number;
  headers?: Record<string, string>;
  /** Rejects the request with this, as a dropped connection does. */
  networkError?: Error;
  status?: number;
}

export type NihResponder = (request: NihRequest) => NihReply;

export interface FakeNih {
  /** Answers the next requests to either endpoint, one each, ahead of the standing answers. */
  next(...replies: NihReply[]): void;
  /** Sets the standing answer to project searches: rows to serve, or a function of the request. */
  projects(answer: readonly SourceProject[] | NihResponder): void;
  /** Sets the standing answer to publication searches. */
  publications(answer: readonly SourcePublication[] | NihResponder): void;
  /** Every request sent so far, oldest first. */
  readonly requests: readonly NihRequest[];
}

/** `AgencyIcAdmin` in a request is `agency_ic_admin` on a row. */
function toRowField(name: string): string {
  return name.replace(/(?<=.)(?=[A-Z])/g, '_').toLowerCase();
}

function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a ?? '').localeCompare(String(b ?? ''));
}

/**
 * Answers one request from a whole set of rows, as the live API does: sorted by `sort_field`, cut by `offset`
 * and `limit`, and holding only `include_fields`. An offset equal to the total is an empty page, one above it
 * is a 400 that names the total, and a page size or an offset out of range is a 400 that names nothing.
 */
export function pageOf(
  rows: readonly (SourceProject | SourcePublication)[],
  { body, url }: NihRequest,
): NihReply {
  const endpoint: Endpoint = url.endsWith('/publications/search') ? 'publications' : 'projects';
  const { include_fields, limit, offset, sort_field, sort_order } = body;
  if (limit > 500 || offset > LAST_OFFSET[endpoint]) {
    return { status: 400, body: { message: 'Not a valid request.' } };
  }
  if (offset > rows.length) {
    const message = `Requested offset ${offset} exceeded total records count of ${rows.length}`;
    return { status: 400, body: { message } };
  }
  const direction = sort_order === 'desc' ? -1 : 1;
  const set = sort_field
    ? rows.toSorted(
        (a, b) => direction * compare(Reflect.get(a, sort_field), Reflect.get(b, sort_field)),
      )
    : rows;
  const wanted = include_fields && new Set(include_fields.map(toRowField));
  return {
    body: {
      meta: {
        limit,
        offset,
        properties:
          endpoint === 'projects'
            ? { URL: 'https:/reporter.nih.gov/search/Fake-Search_Id/projects' }
            : {},
        search_id: endpoint === 'projects' ? 'Fake-Search_Id' : null,
        sort_field: sort_field ?? null,
        sort_order: sort_order ?? 'ASC',
        sorted_by_relevance: true,
        total: rows.length,
      },
      results: set
        .slice(offset, offset + limit)
        .map((row) =>
          Object.fromEntries(Object.entries(row).filter(([field]) => !wanted || wanted.has(field))),
        ),
    },
  };
}

/** Waits like a slow server, and gives up like `fetch` when the request is aborted. */
function answerAfter(delayMs: number, signal: AbortSignal, onAbort: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      onAbort();
      reject(signal.reason);
    };
    const timer = Number.isFinite(delayMs) ? setTimeout(finish, delayMs) : undefined;
    function finish() {
      signal.removeEventListener('abort', abort);
      resolve();
    }
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}

/**
 * Puts a fake NIH behind `fetch` and a new `ReporterService` in front of it for each test in the file, and
 * takes both down afterwards. A test fails when a request goes anywhere but the two search endpoints, when it
 * gave no answer for one that was sent, or when its responder throws. The code under test would read each of
 * those as an outage.
 *
 * @example
 * ```ts
 * useFakeClock();
 * const nih = useFakeNih();
 *
 * it('reads the second page', async () => {
 *   nih.projects(projectRows(600));
 *   nih.next({ status: 500 }); // the first request fails, and the retry gets the rows
 *   await settle(runTheTool());
 *   expect(nih.requests.map(({ body }) => body.offset)).toEqual([0, 0, 500]);
 * });
 * ```
 *
 * @param options - `requestIntervalMs` defaults to 1,100, the server's own default. Without a fake clock,
 *   pass 0 so that no test waits.
 */
export function useFakeNih({ requestIntervalMs = 1100 } = {}): FakeNih {
  const requests: NihRequest[] = [];
  const faults: unknown[] = [];
  const queued: NihReply[] = [];
  const unset: NihResponder = ({ url }) => {
    throw new Error(`This test gave the fake NIH no answer for ${url}`);
  };
  const standing: Record<Endpoint, NihResponder> = { projects: unset, publications: unset };
  let startedAt = 0;

  /** Keeps `fault` for the end of the test. What `fetch` rejects with gets its URLs blanked out on the way up. */
  const failWith = (fault: unknown): never => {
    faults.push(fault);
    throw new Error('The fake NIH could not answer.');
  };

  const replyTo = (endpoint: Endpoint, request: NihRequest): NihReply => {
    try {
      return queued.shift() ?? standing[endpoint](request);
    } catch (error) {
      return failWith(error);
    }
  };

  const respondFrom = (endpoint: Endpoint) => async (request: Request) => {
    const sent: NihRequest = {
      aborted: false,
      atMs: Date.now() - startedAt,
      body: (await request.json()) as NihRequestBody,
      headers: request.headers,
      method: request.method,
      url: request.url,
    };
    requests.push(sent);
    const { body, delayMs = 0, headers = {}, networkError, status = 200 } = replyTo(endpoint, sent);
    if (delayMs > 0 || request.signal.aborted) {
      await answerAfter(delayMs, request.signal, () => {
        sent.aborted = true;
      });
    }
    if (networkError) throw networkError;
    const isRaw = body === undefined || typeof body === 'string' || body instanceof ReadableStream;
    return new Response(isRaw ? body : JSON.stringify(body), { headers, status });
  };

  const http = createFetchMock([], {
    onUnhandled: ({ method, url }) =>
      failWith(new Error(`The fake NIH has no route for ${method} ${url}`)),
  });

  beforeEach(() => {
    requests.length = 0;
    faults.length = 0;
    queued.length = 0;
    standing.projects = unset;
    standing.publications = unset;
    startedAt = Date.now();
    for (const endpoint of ['projects', 'publications'] as const) {
      http.route({
        match: (request) => {
          const url = new URL(request.url);
          return url.origin === ORIGIN && url.pathname === `/v2/${endpoint}/search`;
        },
        method: 'POST',
        respond: respondFrom(endpoint),
      });
    }
    http.install();
    initReporterService({ requestIntervalMs });
  });

  afterEach(() => {
    disposeReporterService();
    http.restore();
    http.reset();
    if (faults.length > 0) throw faults[0];
  });

  const answerWith =
    (endpoint: Endpoint) =>
    (answer: readonly (SourceProject | SourcePublication)[] | NihResponder) => {
      standing[endpoint] =
        typeof answer === 'function' ? answer : (request) => pageOf(answer, request);
    };

  return {
    next: (...replies) => {
      queued.push(...replies);
    },
    projects: answerWith('projects'),
    publications: answerWith('publications'),
    requests,
  };
}
