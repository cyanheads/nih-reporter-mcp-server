/**
 * @fileoverview Lookups that take several requests and are cut off at one after the first, by NIH or by their
 * caller. What was read until then is not the answer, so the call has to end in its error alone, and a call
 * that was cancelled sends nothing more.
 * @module tests/mcp-server/tools/definitions/lookup-tools-interrupted.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { grantYear, person } from '../../../fixtures/lookup-rows.js';
import {
  projectRow,
  publicationRow,
  type SourceProject,
  type SourcePublication,
} from '../../../fixtures/source-rows.js';
import { settle, useFakeClock } from '../../../helpers/fake-clock.js';
import {
  type FakeNih,
  type NihReply,
  type NihResponder,
  pageOf,
  useFakeNih,
} from '../../../helpers/fake-nih.js';
import { TOOLS } from '../../../helpers/lookup-tools.js';
import { textOf } from '../../../helpers/markdown.js';
import { serve } from '../../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

const wren = person('Wren', 'Tolliver', 801);

/** One row more than a page holds, so that whatever reads them takes two requests. */
const MORE_THAN_A_PAGE = Array.from({ length: 501 }, (_, index) => index);

/** One grant with 1,001 award-years, all of them naming one person. */
const LONG_GRANT = Array.from({ length: 1001 }, (_, index) =>
  grantYear(11_300_000 + index, 'R01CA930001', 1985 + (index % 40), {
    award_amount: 1000,
    principal_investigators: [wren],
  }),
);

interface Lookup {
  arrange(source: FakeNih): void;
  /** Requests a call makes when nothing goes wrong, as endpoint and offset. */
  asks: readonly string[];
  input: object;
  tool: keyof typeof TOOLS;
  /** Enough of the whole answer to tell it from one with a page missing. */
  whole: object;
}

const LOOKUPS = {
  'a search that checks a code first': {
    tool: 'search',
    input: { activity_codes: ['Z9Z'], limit: 3 },
    arrange: (source) => source.projects([projectRow(), projectRow({ appl_id: 10_000_002 })]),
    asks: ['projects 0', 'projects 0'],
    whole: { total: 2, code_resolution: [{ value: 'Z9Z', status: 'unlisted_confirmed' }] },
  },
  'a grant with a long history': {
    tool: 'getProject',
    input: { project: 'R01CA930001' },
    arrange: (source) =>
      serve(source, {
        links: [publicationRow({ coreproject: 'R01CA930001', pmid: 36_000_001 })],
        projects: LONG_GRANT,
      }),
    asks: ['projects 0', 'projects 500', 'projects 1000', 'projects 0', 'publications 0'],
    whole: {
      history_total: 1001,
      totals: { award_years: 1001, total_award_amount: 1_001_000 },
      publications: { total_links: 1, pmids: [36_000_001] },
      truncated: true,
    },
  },
  'the articles of two grants': {
    tool: 'links',
    input: { projects: ['R01CA930001', 'R01CA930002'] },
    arrange: (source) =>
      serve(source, {
        links: [
          publicationRow({ coreproject: 'R01CA930001', pmid: 36_000_001 }),
          publicationRow({ coreproject: 'R01CA930002', pmid: 36_000_002 }),
        ],
      }),
    asks: ['publications 0', 'publications 0'],
    whole: { projects: [{ pmids: [36_000_001] }, { pmids: [36_000_002] }] },
  },
  'the grants of an article with many': {
    tool: 'links',
    input: { pmids: ['36000001'] },
    arrange: (source) =>
      serve(source, {
        links: MORE_THAN_A_PAGE.map((index) =>
          publicationRow({
            applid: 11_400_000 + index,
            coreproject: `R01CA${940_000 + index}`,
            pmid: 36_000_001,
          }),
        ),
        projects: MORE_THAN_A_PAGE.map((index) =>
          grantYear(11_400_000 + index, `R01CA${940_000 + index}`, 2024),
        ),
      }),
    asks: ['publications 0', 'publications 500', 'projects 0', 'projects 0'],
    whole: { articles: [{ grants: { length: 501 }, linked: true }], truncated: false },
  },
  'an investigator with many awards, by name': {
    tool: 'portfolio',
    input: { pi_name: 'Tolliver, Wren' },
    arrange: (source) =>
      serve(source, {
        links: MORE_THAN_A_PAGE.map((index) =>
          publicationRow({ coreproject: 'R01CA930001', pmid: 36_000_001 + index }),
        ),
        projects: LONG_GRANT.slice(0, 501),
      }),
    asks: [
      'projects 0',
      'projects 500',
      'projects 0',
      'projects 500',
      'publications 0',
      'publications 500',
    ],
    whole: {
      status: 'resolved',
      candidates_complete: true,
      totals: { award_years: 501, total_award_amount: 501_000 },
      publication_links: { total_links: 501, distinct_pmids: 501, complete: true },
    },
  },
} as const satisfies Record<string, Lookup>;

/** Every place after the first request where a lookup can be cut off. `answered` requests came before it. */
const PLACES = Object.entries<Lookup>(LOOKUPS).flatMap(([name, lookup]) =>
  lookup.asks.slice(1).map((ask, index) => ({ ...lookup, answered: index + 1, ask, name })),
);

const asked = () =>
  nih.requests.map(
    ({ body, url }) =>
      `${url.endsWith('/publications/search') ? 'publications' : 'projects'} ${body.offset}`,
  );

/** Serves the lookup's rows to the first `answered` requests, and `reply` to all after them until told to stop. */
function interruptAfter({ arrange }: Lookup, answered: number, reply: NihReply): () => void {
  let isDown = true;
  const behind =
    (endpoint: 'projects' | 'publications') =>
    (answer: NihResponder | readonly (SourceProject | SourcePublication)[]) =>
      nih[endpoint]((request) => {
        if (isDown && nih.requests.length > answered) return reply;
        return typeof answer === 'function' ? answer(request) : pageOf(answer, request);
      });
  arrange({ ...nih, projects: behind('projects'), publications: behind('publications') });
  return () => {
    isDown = false;
  };
}

const run = ({ input, tool }: Lookup, signal?: AbortSignal) =>
  runToolContract(TOOLS[tool], input as never, { context: signal ? { signal } : {} });

type Result = Awaited<ReturnType<typeof run>>;

/** Every row behind these lookups carries one of these: the start of a grant number or of a PMID. */
const SOMETHING_READ = /R01CA9|360000/;

/** Checks that `result` is an error on both surfaces with nothing of the answer beside it. */
function expectOnlyError(result: Result, error: { code: number; reason?: string }): void {
  expect(result.isError).toBe(true);
  const { error: failure, ...rest } = result.structuredContent as {
    error: { code: number; data?: { reason?: string }; message: string };
  };
  expect(rest).toEqual({});
  expect({ code: failure.code, reason: failure.data?.reason }).toEqual({
    reason: undefined,
    ...error,
  });
  const text = textOf(result);
  expect(text).toContain(failure.message);
  expect(text).not.toMatch(SOMETHING_READ);
}

const FAILURES = [
  {
    reason: 'upstream_unavailable',
    code: JsonRpcErrorCode.ServiceUnavailable,
    reply: { status: 503 },
    attempts: 3,
  },
  {
    reason: 'upstream_refused',
    code: JsonRpcErrorCode.RateLimited,
    reply: { status: 403 },
    attempts: 1,
  },
  {
    reason: 'unexpected_response',
    code: JsonRpcErrorCode.SerializationError,
    reply: { body: { meta: { total: 'many' } } },
    attempts: 1,
  },
] as const;

describe.each(PLACES)('$name, at request $answered ($ask)', (place) => {
  const { answered, asks, whole } = place;

  it.each(FAILURES)(
    'fails as a whole when NIH does: $reason',
    async ({ attempts, code, reason, reply }) => {
      interruptAfter(place, answered, reply);
      expectOnlyError(await settle(run(place)), { code, reason });
      // Nothing is asked after the request that failed.
      expect(asked()).toEqual([
        ...asks.slice(0, answered),
        ...Array.from({ length: attempts }, () => asks[answered]),
      ]);
    },
  );

  it('fails as a whole when NIH stops answering, and picks up there when repeated', async () => {
    const recover = interruptAfter(place, answered, { delayMs: Number.POSITIVE_INFINITY });
    expectOnlyError(await settle(run(place)), {
      code: JsonRpcErrorCode.Timeout,
      reason: 'deadline_exceeded',
    });
    expect(asked().slice(0, answered)).toEqual(asks.slice(0, answered));

    recover();
    const sent = nih.requests.length;
    const result = await settle(run(place));
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject(whole);
    expect(textOf(result)).toMatch(SOMETHING_READ);
    expect(asked().slice(sent)).toEqual(asks.slice(answered));
  });

  it.each([
    // Requests start 1,100 ms apart, so half a second after the last answer the next one is still queued.
    { when: 'before it is sent', reply: {}, sent: answered, waitMs: 500 },
    {
      when: 'while NIH is answering',
      reply: { delayMs: Number.POSITIVE_INFINITY },
      sent: answered + 1,
      waitMs: 1600,
    },
    // The first retry waits a second.
    {
      when: 'before it is tried again',
      reply: { status: 503 },
      sent: answered + 1,
      waitMs: 1600,
    },
  ])('sends nothing more once cancelled $when', async ({ reply, sent, waitMs }) => {
    const caller = new AbortController();
    interruptAfter(place, answered, reply);
    const call = run(place, caller.signal);
    await vi.advanceTimersByTimeAsync((answered - 1) * 1100 + waitMs);
    expect(asked()).toEqual(asks.slice(0, sent));

    caller.abort();
    const result = await settle(call);
    expectOnlyError(result, { code: JsonRpcErrorCode.RequestCancelled });
    expect(textOf(result)).toContain('The caller cancelled this request.');
    // Longer than any deadline or retry could still be waiting.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(asked()).toEqual(asks.slice(0, sent));
  });
});
