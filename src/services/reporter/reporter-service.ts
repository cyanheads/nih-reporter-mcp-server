/**
 * @fileoverview The one path to the NIH RePORTER API. It paces every request in the process, retries
 * outages, caches answers for an hour, shares identical requests in flight, and turns each failure into a
 * typed error with a `data.reason` the tools declare.
 * @module services/reporter/reporter-service
 */

import { z } from '@cyanheads/mcp-ts-core';
import { config } from '@cyanheads/mcp-ts-core/config';
import {
  JsonRpcErrorCode,
  McpError,
  rateLimited,
  requestCancelled,
  serializationError,
  serviceUnavailable,
  timeout,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';
import {
  createPacer,
  fetchWithTimeout,
  type Pacer,
  type RetryAttempt,
  withRetry,
} from '@cyanheads/mcp-ts-core/utils';
import { getServerConfig, type ServerConfig } from '@/config/server-config.js';
import type { CallBudget } from './call-budget.js';
import { ProjectResponseSchema, PublicationResponseSchema } from './reporter-schemas.js';
import { canonicalJson, ResponseCache } from './response-cache.js';
import type { ProjectCriteria, UpstreamProject } from './types.js';

const API_URL = 'https://api.reporter.nih.gov/v2';

/** The most rows NIH returns in one request. */
export const MAX_PAGE_ROWS = 500;
/** How many rows of a project search can be reached by paging. */
export const PROJECT_WINDOW = 15_000;
/** How many links of a publication search can be reached by paging. */
export const PUBLICATION_WINDOW = 10_000;

/** What identifies an award-year. The row schema requires both, so every search asks for them. */
const IDENTITY_FIELDS = ['ApplId', 'FiscalYear'] as const;

const REQUEST_TIMEOUT_MS = 20_000;
/** Time kept back for the answer: the slowest full page seen took 2.8 seconds. */
const RESPONSE_RESERVE_MS = 3000;

const RETRYABLE_REASONS: ReadonlySet<unknown> = new Set([
  'deadline_exceeded',
  'queue_full',
  'upstream_refused',
  'upstream_unavailable',
]);

type Endpoint = 'projects' | 'publications';

interface SearchBody {
  criteria: ProjectCriteria | { core_project_nums: string[] } | { pmids: number[] };
  include_fields?: readonly string[];
  limit: number;
  offset: number;
  sort_field?: string;
  sort_order?: SortOrder;
}

/** One request on its way, and everyone waiting for it. */
interface Flight {
  readonly controller: AbortController;
  readonly text: Promise<string>;
  waiters: number;
}

export type SortOrder = 'asc' | 'desc';

export interface ProjectSearchRequest {
  criteria: ProjectCriteria;
  /** Response fields in PascalCase, beside `ApplId` and `FiscalYear`, which are always sent. */
  fields: readonly string[];
  /** Skips the cache and overwrites its entry. */
  fresh?: boolean;
  limit: number;
  offset?: number;
  sort?: { field: string; order: SortOrder };
}

export interface ProjectPage {
  rows: UpstreamProject[];
  /** The same search on the RePORTER site. */
  searchUrl: string | null;
  total: number;
}

export interface ProjectReadRequest {
  criteria: ProjectCriteria;
  fields: readonly string[];
  /** Pages this call may read. A restart gets the same number again. */
  maxPages: number;
  /** Return after the first page, incomplete, when more rows than this match. */
  maxTotal?: number;
  order?: SortOrder;
  /** Where an earlier read of the same criteria stopped. */
  resume?: { lastApplId: number; rowsRead: number; total: number };
}

export interface ProjectRead {
  complete: boolean;
  /** The set changed since `resume` was recorded, so these rows start again from row 0. */
  restarted: boolean;
  /** New rows only when resuming. */
  rows: UpstreamProject[];
  /** The retryable failure that ended the read after its first page. */
  stoppedBy: McpError | null;
  total: number;
}

export interface PublicationSearchRequest {
  criteria: { core_project_nums: string[] } | { pmids: number[] };
  limit: number;
  offset?: number;
}

export interface PublicationLink {
  /** The grant's latest application. */
  appl_id: number;
  core_project_num: string;
  pmid: number;
}

export interface PublicationPage {
  links: PublicationLink[];
  total: number;
}

/** The `data.reason` of a typed error, or undefined for any other throw. */
export function reasonOf(error: unknown): unknown {
  return error instanceof McpError ? error.data?.reason : undefined;
}

function deadlineExceeded(cause?: unknown): McpError {
  return timeout(
    'This call ran out of time before NIH RePORTER answered.',
    { reason: 'deadline_exceeded' },
    { cause },
  );
}

function unavailable(message: string, cause?: unknown): McpError {
  return serviceUnavailable(message, { reason: 'upstream_unavailable' }, { cause });
}

function unexpectedResponse(cause?: unknown): McpError {
  return serializationError(
    'NIH RePORTER answered in a format this server cannot read.',
    { reason: 'unexpected_response' },
    { cause },
  );
}

/** Why a call that has stopped waiting did so. A cancellation outranks a deadline that passed with it. */
function endOfCall(call: CallBudget): McpError {
  return call.ctx.signal.aborted
    ? requestCancelled('The caller cancelled this request.')
    : deadlineExceeded();
}

/**
 * Parses a complete response body. No error raised here quotes the body, which is third-party text.
 *
 * @throws {McpError} `upstream_unavailable` when the body isn't JSON at all (NIH's maintenance page is a
 *   200), or `unexpected_response` when it is JSON that is malformed or has another shape.
 */
function parseBody<T extends z.ZodType>(schema: T, text: string): z.output<T> {
  if (!/^\s*[[{]/.test(text)) {
    throw unavailable('NIH RePORTER answered with a page instead of data.');
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // The SyntaxError quotes the text around the fault, so it is dropped rather than chained.
    throw unexpectedResponse();
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw unexpectedResponse(parsed.error);
  return parsed.data;
}

const RESPONSE_SCHEMAS = {
  projects: ProjectResponseSchema,
  publications: PublicationResponseSchema,
} as const satisfies Record<Endpoint, z.ZodType>;

/**
 * NIH answers an offset past the last row with a 400 that names the real total. Returns the empty page it
 * stands for, or undefined for any other 400.
 */
function emptyPagePastEnd(errorBody: unknown): string | undefined {
  if (typeof errorBody !== 'string') return;
  const total = /Requested offset \d+ exceeded total records count of (\d+)/.exec(errorBody)?.[1];
  return total && JSON.stringify({ meta: { total: Number(total) }, results: [] });
}

/** What NIH says is wrong with a request, which it sends as a list of short texts such as "Invalid org name". */
function statedReasons(errorBody: unknown): string[] {
  try {
    return z.array(z.string()).parse(JSON.parse(String(errorBody)));
  } catch {
    return [];
  }
}

/** Sorts a failed exchange into the reasons the tools declare. Aborts and unknown throws pass through. */
function classifyExchangeError(error: unknown): unknown {
  if (!(error instanceof McpError)) return error;
  const { body, errorSource, retryAfter, status } = error.data ?? {};
  if (typeof status !== 'number') {
    if (error.code === JsonRpcErrorCode.ServiceUnavailable || errorSource === 'FetchTimeout') {
      return reasonOf(error) ? error : unavailable('NIH RePORTER did not answer.', error);
    }
    return error;
  }
  // No cause from here down: the error for a status holds the response body.
  if (status === 403 || status === 429) {
    return rateLimited('NIH RePORTER refused the request.', {
      reason: 'upstream_refused',
      ...(retryAfter !== undefined && { retryAfter }),
    });
  }
  if (status >= 500 || status === 408 || status === 425) {
    return unavailable(`NIH RePORTER answered with HTTP ${status}.`);
  }
  // A redirect or a missing endpoint is a moved API, not something the caller's filters can fix.
  if (status < 400 || status === 404 || status === 405 || status === 410) {
    return unexpectedResponse();
  }
  const stated = statedReasons(body);
  return validationError(
    `NIH RePORTER rejected the request (HTTP ${status})${stated.length > 0 ? `: ${stated.join('; ')}` : ''}.`,
    { reason: 'upstream_rejected', status, ...(stated.length > 0 && { stated_reasons: stated }) },
  );
}

/** Settles with `promise`, or rejects with the signal's reason if that comes first. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** NIH sends `https:/reporter…`, one slash short. */
function restoreUrl(url: string | null | undefined): string | null {
  const restored = url?.replace(/^(https?:)\/+/, '$1//');
  return restored && URL.canParse(restored) ? restored : null;
}

/** Whether a page carries on from the rows already read. */
function continues(
  page: ProjectPage,
  read: { lastApplId: number; order: SortOrder; overlap: number; total: number },
): boolean {
  if (page.total !== read.total) return false;
  if (read.overlap && page.rows[0]?.appl_id !== read.lastApplId) return false;
  let previous = read.lastApplId;
  for (const { appl_id } of page.rows.slice(read.overlap)) {
    if (read.order === 'asc' ? appl_id <= previous : appl_id >= previous) return false;
    previous = appl_id;
  }
  return true;
}

/** Queries NIH RePORTER for every tool in the process. */
export class ReporterService {
  readonly #cache = new ResponseCache();
  readonly #flights = new Map<string, Flight>();
  readonly #pacer: Pacer;
  /** Failures that say only that the request's starter had no time left. Another waiter may still have some. */
  readonly #outOfTime = new WeakSet<McpError>();
  /** Aborted when NIH refuses a request, which turns away every caller still in the queue. */
  #gate = new AbortController();

  constructor({ requestIntervalMs }: Pick<ServerConfig, 'requestIntervalMs'>) {
    this.#pacer = createPacer({
      name: 'nih-reporter',
      minStartGapMs: requestIntervalMs,
      maxConcurrent: 4,
      maxQueueDepth: 30,
      cooldown: { baseMs: 60_000, maxMs: 900_000 },
    });
  }

  /**
   * Reads one page of award-years. An offset past the last row is an empty page with the real total.
   *
   * @param req - `offset` stays below {@link PROJECT_WINDOW}, and the page is cut at that window.
   */
  async searchProjects(req: ProjectSearchRequest, call: CallBudget): Promise<ProjectPage> {
    const { criteria, fields, fresh = false, limit, offset = 0, sort } = req;
    const text = await this.#fetchText(
      'projects',
      {
        criteria,
        include_fields: [...new Set([...IDENTITY_FIELDS, ...fields])],
        limit: Math.min(limit, MAX_PAGE_ROWS, PROJECT_WINDOW - offset),
        offset,
        ...(sort && { sort_field: sort.field, sort_order: sort.order }),
      },
      call,
      fresh,
    );
    const { meta, results } = parseBody(ProjectResponseSchema, text);
    return {
      rows: results ?? [],
      searchUrl: restoreUrl(meta.properties?.URL),
      total: meta.total,
    };
  }

  /**
   * Reads award-years in `appl_id` order, page after page, until the set, `maxPages`, or the call's time
   * runs out. Pages cached before and after NIH's weekly refresh can meet in one read, so each page has to
   * carry on from the last; one that doesn't is fetched again past the cache, and then the whole read is.
   *
   * @throws {McpError} The first page's failure, any failure a retry can't fix, a cancellation, or
   *   `upstream_unavailable` when the set changes during a read that bypassed the cache throughout.
   */
  async readAllProjects(req: ProjectReadRequest, call: CallBudget): Promise<ProjectRead> {
    const first = await this.#readPass(req, call, false);
    if (first) return { ...first, restarted: false };
    const { resume, ...fromStart } = req;
    const second = await this.#readPass(fromStart, call, true);
    if (second) return { ...second, restarted: resume !== undefined };
    throw unavailable('NIH RePORTER changed this set of awards while it was being read.');
  }

  /** Reads one page of grant and article links, newest article first. */
  async searchPublications(
    req: PublicationSearchRequest,
    call: CallBudget,
  ): Promise<PublicationPage> {
    const { criteria, limit, offset = 0 } = req;
    const text = await this.#fetchText(
      'publications',
      {
        criteria,
        limit: Math.min(limit, MAX_PAGE_ROWS, PUBLICATION_WINDOW - offset),
        offset,
        sort_field: 'pmid',
        sort_order: 'desc',
      },
      call,
      false,
    );
    const { meta, results } = parseBody(PublicationResponseSchema, text);
    return {
      links: (results ?? []).map(({ applid, coreproject, pmid }) => ({
        appl_id: applid,
        core_project_num: coreproject,
        pmid,
      })),
      total: meta.total,
    };
  }

  /** Ends every request, queued or sent, and forgets every answer. */
  dispose(): void {
    for (const { controller } of this.#flights.values()) {
      controller.abort(requestCancelled('The server is shutting down.'));
    }
    this.#pacer.dispose();
    this.#cache.clear();
  }

  /** One attempt at a whole read. Null when the pages don't fit together. */
  async #readPass(
    req: ProjectReadRequest,
    call: CallBudget,
    fresh: boolean,
  ): Promise<Omit<ProjectRead, 'restarted'> | null> {
    const { criteria, fields, maxPages, maxTotal, order = 'asc', resume } = req;
    const rows: UpstreamProject[] = [];
    let count = resume?.rowsRead ?? 0;
    let known = resume && { lastApplId: resume.lastApplId, total: resume.total };

    for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
      /** A resumed read asks for its last row again, to prove that the set is still the same. */
      const overlap = resume && pageIndex === 0 ? 1 : 0;
      const request: ProjectSearchRequest = {
        criteria,
        fields,
        limit: MAX_PAGE_ROWS,
        offset: count - overlap,
        sort: { field: 'appl_id', order },
      };
      const fits = (page: ProjectPage) => {
        const reached = count - overlap + page.rows.length;
        const advances = page.rows.length > overlap || reached === page.total;
        return (
          advances &&
          reached <= page.total &&
          (!known || continues(page, { ...known, order, overlap }))
        );
      };

      let page: ProjectPage;
      try {
        page = await this.searchProjects({ ...request, fresh }, call);
        if (!fits(page)) {
          if (fresh) return null;
          page = await this.searchProjects({ ...request, fresh: true }, call);
          if (!fits(page)) return null;
        }
      } catch (error) {
        if (known && pageIndex > 0 && error instanceof McpError && isRetryable(error)) {
          return { complete: false, rows, stoppedBy: error, total: known.total };
        }
        throw error;
      }

      const added = page.rows.slice(overlap);
      for (const row of added) rows.push(row);
      count += added.length;
      const last = added.at(-1);
      if (!last || count === page.total) {
        return { complete: true, rows, stoppedBy: null, total: page.total };
      }
      known = { lastApplId: last.appl_id, total: page.total };
      if (page.total > (maxTotal ?? Number.POSITIVE_INFINITY) || count >= PROJECT_WINDOW) break;
    }
    return { complete: false, rows, stoppedBy: null, total: known?.total ?? 0 };
  }

  /** Answers from the cache, from an identical request already in flight, or with a new request. */
  async #fetchText(
    endpoint: Endpoint,
    body: SearchBody,
    call: CallBudget,
    fresh: boolean,
  ): Promise<string> {
    const key = `${endpoint} ${canonicalJson(body)}`;
    for (;;) {
      if (call.ctx.signal.aborted) throw endOfCall(call);
      const cached = fresh ? undefined : this.#cache.get(key);
      if (cached !== undefined) return cached;
      const joined = this.#flights.get(key);
      const flight = joined ?? this.#launch(key, endpoint, body, call);
      try {
        return await this.#join(key, flight, call.signal);
      } catch (error) {
        if (call.signal.aborted) throw endOfCall(call);
        const startersOwnFault = error instanceof McpError && this.#outOfTime.has(error);
        if (!joined || !startersOwnFault) throw error;
      }
    }
  }

  /** Waits for a flight. The last waiter to leave takes the request down with it. */
  async #join(key: string, flight: Flight, signal: AbortSignal): Promise<string> {
    flight.waiters += 1;
    try {
      return await untilAborted(flight.text, signal);
    } finally {
      flight.waiters -= 1;
      if (flight.waiters === 0 && this.#flights.get(key) === flight) {
        // Removed first, so that nobody can join a request that is about to be aborted.
        this.#flights.delete(key);
        flight.controller.abort(requestCancelled('Nobody is waiting for this request.'));
      }
    }
  }

  #launch(key: string, endpoint: Endpoint, body: SearchBody, call: CallBudget): Flight {
    const controller = new AbortController();
    const flight: Flight = {
      controller,
      text: this.#request(endpoint, body, call, controller.signal)
        .then((text) => {
          this.#cache.set(key, text);
          return text;
        })
        .finally(() => {
          if (this.#flights.get(key) === flight) this.#flights.delete(key);
        }),
      waiters: 0,
    };
    this.#flights.set(key, flight);
    return flight;
  }

  /** Sends one request, with retries, inside the time its starter has left. */
  async #request(
    endpoint: Endpoint,
    body: SearchBody,
    call: CallBudget,
    signal: AbortSignal,
  ): Promise<string> {
    try {
      return await withRetry((attempt) => this.#attempt(endpoint, body, call, attempt), {
        baseDelayMs: 1000,
        context: call.ctx,
        deadlineMs: call.remainingMs(),
        isTransient: (error) => reasonOf(error) === 'upstream_unavailable',
        maxRetries: 2,
        operation: 'NIH RePORTER request',
        signal,
      });
    } catch (error) {
      if (reasonOf(error) === 'retry_deadline_exceeded') {
        throw this.#startersFault(deadlineExceeded(error));
      }
      throw error;
    }
  }

  /** Queues for a slot and sends the request once. Sends nothing without time left for an answer. */
  async #attempt(
    endpoint: Endpoint,
    body: SearchBody,
    call: CallBudget,
    { remainingMs, signal }: RetryAttempt,
  ): Promise<string> {
    if (this.#pacer.cooldown.remainingMs > 0) throw this.#refusal();
    const maxWaitMs = remainingMs - RESPONSE_RESERVE_MS;
    if (maxWaitMs <= 0) throw this.#startersFault(deadlineExceeded());
    const endsAt = Date.now() + remainingMs;
    const gate = this.#gate.signal;
    try {
      return await this.#pacer.run(
        () => {
          const timeoutMs = Math.min(REQUEST_TIMEOUT_MS, endsAt - Date.now());
          if (timeoutMs <= 0) throw this.#startersFault(deadlineExceeded());
          return this.#exchange(endpoint, body, call, signal, timeoutMs);
        },
        { maxWaitMs, signal: AbortSignal.any([signal, gate]) },
      );
    } catch (error) {
      switch (reasonOf(error)) {
        case 'upstream_refused': {
          // The pacer closed its cooldown before this rejection arrived, so no queued caller can start now.
          const closing = this.#gate;
          this.#gate = new AbortController();
          closing.abort();
          throw this.#refusal();
        }
        case 'pacer_shed':
          throw this.#shed(error as McpError);
        default:
          throw gate.aborted && error === gate.reason ? this.#refusal() : error;
      }
    }
  }

  async #exchange(
    endpoint: Endpoint,
    body: SearchBody,
    call: CallBudget,
    signal: AbortSignal,
    timeoutMs: number,
  ): Promise<string> {
    try {
      const response = await fetchWithTimeout(
        `${API_URL}/${endpoint}/search`,
        timeoutMs,
        call.ctx,
        {
          body: JSON.stringify(body),
          expectedStatuses: [400],
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': `nih-reporter-mcp-server/${config.mcpServerVersion} (+https://github.com/cyanheads/nih-reporter-mcp-server)`,
          },
          method: 'POST',
          // Following one would send the caller's search to an address this server doesn't know.
          redirect: 'manual',
          signal,
        },
      );
      const text = await response.text();
      parseBody(RESPONSE_SCHEMAS[endpoint], text);
      return text;
    } catch (error) {
      if (error instanceof McpError && error.data?.status === 400) {
        const emptyPage = emptyPagePastEnd(error.data.body);
        if (emptyPage) return emptyPage;
      }
      throw classifyExchangeError(error);
    }
  }

  #refusal(): McpError {
    return rateLimited('NIH RePORTER is refusing requests from this server.', {
      reason: 'upstream_refused',
      retryAfter: Math.max(1, Math.ceil(this.#pacer.cooldown.remainingMs / 1000)),
    });
  }

  /** Names why the pacer turned a request away. */
  #shed(error: McpError): McpError {
    if (this.#pacer.cooldown.remainingMs > 0) return this.#refusal();
    const data = { reason: 'queue_full', retryAfter: error.data?.retryAfter };
    return error.data?.shedKind === 'queue_full'
      ? rateLimited('The request queue for NIH RePORTER is full.', data, { cause: error })
      : this.#startersFault(
          rateLimited(
            'The request queue for NIH RePORTER is longer than the time this call has left.',
            data,
            { cause: error },
          ),
        );
  }

  #startersFault(error: McpError): McpError {
    this.#outOfTime.add(error);
    return error;
  }
}

/** Whether repeating the call can succeed: a deadline, a full queue, a refusal, or an outage. */
export function isRetryable(error: McpError): boolean {
  return RETRYABLE_REASONS.has(error.data?.reason);
}

let service: ReporterService | undefined;

/** Starts the service, replacing one already running. Call it in `setup()`. */
export function initReporterService(
  settings: Pick<ServerConfig, 'requestIntervalMs'> = getServerConfig(),
): void {
  service?.dispose();
  service = new ReporterService(settings);
}

/** @throws {Error} When `initReporterService()` has not run. */
export function getReporterService(): ReporterService {
  if (!service) {
    throw new Error('ReporterService is not initialized. Call initReporterService() in setup().');
  }
  return service;
}

/** Stops the queue, ends requests in flight, and clears the cache. Call it in `teardown()`. */
export function disposeReporterService(): void {
  service?.dispose();
  service = undefined;
}
