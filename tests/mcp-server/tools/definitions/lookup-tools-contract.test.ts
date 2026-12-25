/**
 * @fileoverview The four lookup tools against the contract they publish, with counts clamped and with counts
 * refused: answers whose text holds every value, each declared error with its way out on both surfaces, the
 * failures of NIH they share, and a cancellation that stays one.
 * @module tests/mcp-server/tools/definitions/lookup-tools-contract.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UPSTREAM_ERRORS } from '@/mcp-server/tools/upstream-errors.js';
import { getReporterService, initReporterService } from '@/services/reporter/reporter-service.js';
import { FULL_SOURCE_ROW } from '../../../fixtures/full-project.js';
import { contractYear, grantYear, person } from '../../../fixtures/lookup-rows.js';
import { publicationRow } from '../../../fixtures/source-rows.js';
import { openCall } from '../../../helpers/calls.js';
import { useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import {
  type Failure,
  type LookupTool,
  MODES,
  missingFrom,
  silentIn,
} from '../../../helpers/lookup-tools.js';
import { textOf } from '../../../helpers/markdown.js';
import { serve } from '../../../helpers/nih-source.js';

useFakeClock();
// The contract suite awaits each call by itself, so the clock has to run on its own.
beforeEach(() => {
  vi.setTimerTickMode('nextTimerAsync');
});
const nih = useFakeNih();

type ToolName = keyof (typeof MODES)[number]['tools'];
const NAMES = ['search', 'getProject', 'links', 'portfolio'] as const satisfies ToolName[];

const lead = person('Odalys', 'Quarrowby', 99_100_001);
const PROJECTS = [
  { ...FULL_SOURCE_ROW, subproject_id: null },
  { ...FULL_SOURCE_ROW, appl_id: 10_990_078 },
  grantYear(10_990_001, 'R01AG900077', 2010, { principal_investigators: [lead] }),
  grantYear(10_990_002, 'R21CA900078', 2012, {
    principal_investigators: [{ ...lead, profile_id: 99_100_009 }],
  }),
  contractYear(10_990_010, '272201400008C-0-0-1', 2014, { award_amount: 200_000 }),
  contractYear(10_990_011, '272201400008C-P00018-9999-1', 2020, { award_amount: 300_000 }),
];
const LINKS = [38_000_001, 38_000_002, 38_000_003].map((pmid) =>
  publicationRow({ applid: 10_990_077, coreproject: 'P30AG900077', pmid }),
);

/** Calls that fill as much of each output as one call can. */
const ANSWERED: Record<ToolName, { input: object; name: string }[]> = {
  search: [
    {
      name: 'answers with every part of a row',
      input: {
        text: 'tidal',
        include: ['abstract', 'spending_categories', 'program_officers'],
        limit: 1,
        include_subprojects: true,
      },
    },
    {
      name: 'answers without optional row fields',
      input: { text: 'tidal', limit: 1 },
    },
  ],
  getProject: [
    {
      name: 'answers with every list',
      input: {
        project: '5P30AG900077-12',
        include_subprojects: true,
        publication_limit: 2,
      },
    },
    {
      name: 'answers with history_limit 0',
      input: {
        project: '5P30AG900077-12',
        history_limit: 0,
      },
    },
    { name: 'answers a base contract', input: { project: 'HHSN272201400008C' } },
    { name: 'answers a miss', input: { project: 'R01AG999999' } },
  ],
  links: [
    {
      name: 'answers about projects',
      input: { projects: ['P30AG900077', '75N93099D00001'], limit: 2 },
    },
    { name: 'answers about articles', input: { pmids: ['38000001', '1'] } },
    {
      name: 'answers about ten projects and defers the rest',
      input: {
        projects: ['P30AG900077', ...Array.from({ length: 11 }, (_, i) => `R01AG${900_100 + i}`)],
        limit: 2,
        offset: 1,
      },
    },
    {
      name: 'answers about a hundred articles and defers the rest',
      input: { pmids: Array.from({ length: 103 }, (_, index) => `PMID: ${38_000_001 + index}`) },
    },
  ],
  portfolio: [
    { name: 'answers about one person', input: { pi_profile_id: 99_100_001 } },
    { name: 'answers with candidates', input: { pi_name: 'Quarrowby' } },
  ],
};

/** The count above its cap that each tool is sent, and the input it is reported under. */
const ABOVE_CAP: Record<ToolName, { input: object; name: string }> = {
  search: { name: 'limit', input: { text: 'tidal', limit: 501 } },
  getProject: {
    name: 'publication_limit',
    input: { project: 'P30AG900077', publication_limit: 501 },
  },
  links: { name: 'limit', input: { projects: ['P30AG900077'], limit: 501 } },
  portfolio: { name: 'candidate_limit', input: { pi_name: 'Quarrowby', candidate_limit: 101 } },
};

interface Declared {
  input: object;
  reason: string;
  recovery: string;
}

const OWN_ERRORS: Record<ToolName, Declared[]> = {
  search: [
    {
      reason: 'no_filters',
      input: {},
      recovery:
        'Add at least one filter such as text, agencies, or fiscal_years, then call nihreporter_search_projects again.',
    },
    {
      reason: 'unknown_code',
      input: { activity_codes: ['Z9Z'] },
      recovery:
        'Pick a suggested value if this error has one, or list valid ones with nihreporter_list_reference under the topic this error names. Study sections have no topic: copy study_section.code from a row of a broader search.',
    },
    {
      reason: 'ambiguous_code',
      input: { agencies: ['CB'] },
      recovery:
        'Send the parent abbreviation named in this error if the wider set is acceptable. To keep one code only, pick rows by administering_ic.code. nihreporter_list_reference topic ics shows how codes map.',
    },
    {
      reason: 'too_many_unlisted_codes',
      input: { activity_codes: ['Z91', 'Z92', 'Z93', 'Z94', 'Z95', 'Z96'] },
      recovery:
        'Send at most five unlisted codes per call. List known ones with nihreporter_list_reference.',
    },
    {
      reason: 'invalid_identifier',
      input: { project_nums: ['233-03-0034-10'] },
      recovery:
        'Send grant numbers such as R01CA240638 or base contract numbers such as HHSN272201400008C or 75N93019C00051, one to an entry. For a full contract modification number or an appl_id use nihreporter_get_project.',
    },
    {
      reason: 'ambiguous_identifier',
      input: { project_nums: ['AG900077'] },
      recovery:
        'Put the grant you mean in its place, or every grant this error lists, and call nihreporter_search_projects again. nihreporter_get_project with the short number shows what each one is.',
    },
    {
      reason: 'conflicting_filters',
      input: { active_only: true, fiscal_years: [2024] },
      recovery:
        'Drop the input named in this error, or add the one it needs, and call nihreporter_search_projects again. For projects not yet ended in a fiscal year, keep fiscal_years and set date_filters field project_end from today.',
    },
    {
      reason: 'invalid_range',
      input: { award_amount_min: 2, award_amount_max: 1 },
      recovery: 'Correct the range named in this error and call nihreporter_search_projects again.',
    },
    {
      reason: 'invalid_text',
      input: { text: '"tidal' },
      recovery:
        'Correct text as this error says and call nihreporter_search_projects again. nihreporter_list_reference topic text_search has the syntax.',
    },
    {
      reason: 'invalid_name',
      input: { pi_name: '123' },
      recovery:
        'Send a name such as "Last, First", or a last name alone, and call nihreporter_search_projects again.',
    },
    {
      reason: 'invalid_filter',
      input: { opportunity_numbers: ['***'] },
      recovery:
        'Send a name or opportunity number with letters or digits, such as "Mayo" or "PAR-21-035", and call nihreporter_search_projects again.',
    },
    {
      reason: 'offset_beyond_window',
      input: { text: 'tidal', offset: 15_000 },
      recovery:
        'Narrow with fiscal_years, agencies, or activity_codes, or use nihreporter_analyze_funding for totals over the full set.',
    },
  ],
  getProject: [
    {
      reason: 'invalid_identifier',
      input: { project: 'R01CA900' },
      recovery:
        'Send one number: a core number such as R01CA240638, an award number such as 5R01CA240638-03, an appl_id, a base contract number such as HHSN272201400008C or 75N93019C00051, or a contract number copied whole from project_num. Find one with nihreporter_search_projects.',
    },
  ],
  links: [
    {
      reason: 'one_direction_required',
      input: { projects: ['P30AG900077'], pmids: ['1'] },
      recovery:
        'Send projects or pmids, not both, and call nihreporter_get_publication_links again.',
    },
    {
      reason: 'invalid_identifier',
      input: { pmids: ['PMC38000001'] },
      recovery:
        'Send numeric PMIDs, or project numbers like R01CA240638, one to an entry. Find projects with nihreporter_search_projects.',
    },
    {
      reason: 'offset_beyond_window',
      input: { projects: ['P30AG900077'], offset: 10_000 },
      recovery:
        'RePORTER serves only the newest 10,000 links of a grant. Lower the offset, or look up specific articles with the pmids input.',
    },
  ],
  portfolio: [
    {
      reason: 'invalid_name',
      input: { pi_name: '123' },
      recovery:
        'Send a name such as "Last, First", or a last name alone, and call nihreporter_get_pi_portfolio again.',
    },
    {
      reason: 'one_selector_required',
      input: {},
      recovery:
        'Send exactly one of pi_name and pi_profile_id. With only a name, send pi_name: if several people match, the answer lists them with their profile ids.',
    },
    {
      reason: 'conflicting_filters',
      input: { pi_profile_id: 1, org_name: 'WESTERMOOR' },
      recovery:
        'Drop org_name and fiscal_years when sending pi_profile_id. For filtered rows use nihreporter_search_projects with pi_profile_ids, and for filtered totals nihreporter_analyze_funding with pi_profile_ids.',
    },
    {
      reason: 'invalid_filter',
      input: { pi_name: 'Quarrowby', org_name: '*' },
      recovery:
        'Send an organization name with letters or digits, such as "Mayo", or omit org_name, and call nihreporter_get_pi_portfolio again.',
    },
  ],
};

/** Has NIH answer every request of either endpoint in one way. */
const always = (reply: Parameters<typeof nih.next>[0]) => () => {
  nih.projects(() => reply);
  nih.publications(() => reply);
};

/** Each failure of NIH, what brings it about, and the way out a caller reads. */
const NIH_FAILURES = [
  {
    reason: 'queue_full',
    code: JsonRpcErrorCode.RateLimited,
    isRetryable: true,
    recovery:
      'The shared request queue for NIH is full. Wait the retryAfter seconds in this error, then repeat the same call. nihreporter_list_reference still answers.',
    // One request a minute, and another caller has just sent one.
    arrange: async () => {
      initReporterService({ requestIntervalMs: 60_000 });
      nih.projects([]);
      const search = { criteria: { fiscal_years: [1999] }, fields: [], limit: 1 };
      await getReporterService().searchProjects(search, openCall());
    },
  },
  {
    reason: 'upstream_refused',
    code: JsonRpcErrorCode.RateLimited,
    isRetryable: true,
    recovery:
      'NIH is refusing requests from this server for now. Wait the retryAfter seconds, then repeat the call once. nihreporter_list_reference still answers.',
    arrange: always({ status: 403 }),
  },
  {
    reason: 'deadline_exceeded',
    code: JsonRpcErrorCode.Timeout,
    isRetryable: true,
    recovery:
      'Repeat the same call. Pages already read are cached for an hour. If it runs out again, ask for less at once: NIH is slowest on rows deep in a broad search.',
    arrange: always({ delayMs: Number.POSITIVE_INFINITY }),
  },
  {
    reason: 'upstream_unavailable',
    code: JsonRpcErrorCode.ServiceUnavailable,
    isRetryable: true,
    recovery:
      "NIH RePORTER didn't answer after retries. Repeat the call in a minute. nihreporter_list_reference still answers.",
    arrange: always({ status: 503 }),
  },
  {
    reason: 'upstream_rejected',
    code: JsonRpcErrorCode.ValidationError,
    isRetryable: false,
    recovery:
      'Correct the value if this error gives the reason NIH stated. Otherwise call again with fewer values or filters.',
    arrange: always({ status: 400, body: { message: 'Not a valid request.' } }),
  },
  {
    reason: 'unexpected_response',
    code: JsonRpcErrorCode.SerializationError,
    isRetryable: false,
    recovery:
      "NIH answered in a format this server can't read. Try once more, and use https://reporter.nih.gov if it repeats.",
    arrange: always({ body: { rows: [] } }),
  },
] as const;

const ASKS_NIH: Record<ToolName, object> = {
  search: { text: 'tidal' },
  getProject: { project: 'P30AG900077' },
  links: { projects: ['P30AG900077'] },
  portfolio: { pi_profile_id: 99_100_001 },
};

/** The error of a call, checked to carry `recovery` as data and in the text. */
async function failsWith(tool: LookupTool, input: object, recovery: string): Promise<Failure> {
  const result = await runToolContract(tool, input as never);
  const { error } = result.structuredContent as { error: Omit<Failure, 'text'> };
  const text = textOf(result);
  expect(error.data.recovery?.hint).toBe(recovery);
  expect(text).toContain(recovery);
  expect(text).toContain(error.message);
  return { ...error, text };
}

describe.each(MODES)('$mode', ({ clamps, tools }) => {
  describe.each(NAMES)('%s', (name) => {
    const tool: LookupTool = tools[name];

    beforeEach(() => {
      serve(nih, { links: LINKS, projects: PROJECTS });
    });

    toolContractSuite(tool, {
      success: ANSWERED[name].map((call) => ({
        name: call.name,
        input: call.input as never,
        assert: (result) => {
          expect(missingFrom(result as never)).toEqual([]);
          expect(silentIn(tool, tool.output.parse(result.structuredContent))).toEqual([]);
        },
      })),
      errors: [
        // The one code with a lookup is of a kind the fake holds no row for.
        ...OWN_ERRORS[name]
          .filter(({ reason }) => reason !== 'unknown_code')
          .map(({ input, reason }) => ({
            name: `ends in ${reason}`,
            input: input as never,
            code: JsonRpcErrorCode.ValidationError,
            reason,
          })),
        {
          name: 'refuses a count of zero',
          input: { ...ABOVE_CAP[name].input, [ABOVE_CAP[name].name]: 0 } as never,
          code: JsonRpcErrorCode.InvalidParams,
        },
      ],
    });

    it('handles a count above its cap', async () => {
      const { input, name: count } = ABOVE_CAP[name];
      const result = await runToolContract(tool, input as never);
      if (clamps) {
        expect(result.isError).not.toBe(true);
        const cap = name === 'portfolio' ? 100 : 500;
        expect(result.structuredContent).toMatchObject({
          clamped: [{ input: count, requested: cap + 1, applied: cap }],
        });
        expect(textOf(result)).toContain(`${count}: ${cap + 1} requested, ${cap} applied`);
      } else {
        expect(result.structuredContent).toMatchObject({
          error: { code: JsonRpcErrorCode.InvalidParams, message: expect.stringContaining(count) },
        });
        expect(nih.requests).toHaveLength(0);
      }
    });

    if (name === 'getProject') {
      it('handles history_limit above 500 and rejects negative values', async () => {
        const above = await runToolContract(tool, {
          project: 'P30AG900077',
          history_limit: 501,
        } as never);
        if (clamps) {
          expect(above.isError).not.toBe(true);
          expect(above.structuredContent).toMatchObject({
            clamped: [{ input: 'history_limit', requested: 501, applied: 500 }],
          });
          expect(textOf(above)).toContain('history_limit: 501 requested, 500 applied');
        } else {
          expect(above.structuredContent).toMatchObject({
            error: {
              code: JsonRpcErrorCode.InvalidParams,
              message: expect.stringContaining('history_limit'),
            },
          });
          expect(nih.requests).toHaveLength(0);
        }

        const negative = await runToolContract(tool, {
          project: 'P30AG900077',
          history_limit: -1,
        } as never);
        expect(negative.structuredContent).toMatchObject({
          error: {
            code: JsonRpcErrorCode.InvalidParams,
            message: expect.stringContaining('history_limit'),
          },
        });
      });
    }

    it.each(OWN_ERRORS[name])(
      'says the way out of $reason',
      async ({ input, reason, recovery }) => {
        // The other lookup, for a grant number, has two grants to find.
        if (reason === 'unknown_code') nih.projects([]);
        const { code, data } = await failsWith(tool, input, recovery);
        expect({ code, reason: data.reason }).toEqual({
          code: JsonRpcErrorCode.ValidationError,
          reason,
        });
      },
    );

    it.each(NIH_FAILURES)(
      'says the way out of $reason',
      async ({ arrange, code, isRetryable, reason, recovery }) => {
        await arrange();
        const failure = await failsWith(tool, ASKS_NIH[name], recovery);
        expect(failure).toMatchObject({ code, data: { reason, retryable: isRetryable } });
        // Both texts tell the caller to wait this long.
        if (code === JsonRpcErrorCode.RateLimited) expect(failure.data.retryAfter).toBe(60);
      },
    );

    it('declares the errors tested here and no others', () => {
      const tested = [...OWN_ERRORS[name], ...NIH_FAILURES].map(({ reason }) => reason);
      expect(tool.errors?.map(({ reason }) => reason).toSorted()).toEqual(tested.toSorted());
    });

    it.each(['before it starts', 'while NIH is answering'])('is cancelled %s', async (when) => {
      const caller = new AbortController();
      if (when === 'before it starts') caller.abort();
      const reply = () => {
        caller.abort();
        return { delayMs: Number.POSITIVE_INFINITY };
      };
      nih.projects(reply);
      nih.publications(reply);
      const result = await runToolContract(tool, ASKS_NIH[name] as never, {
        context: { signal: caller.signal },
      });
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.RequestCancelled,
          message: 'The caller cancelled this request.',
        },
      });
      expect(nih.requests).toHaveLength(when === 'before it starts' ? 0 : 1);
    });
  });
});

it('the links tool takes the same lists in both modes', () => {
  const [clamping, refusing] = MODES.map(({ tools }) => {
    const { properties } = z.toJSONSchema(tools.links.input, { io: 'input' });
    const { limit: _, ...others } = properties ?? {};
    return others;
  });
  expect(clamping).toEqual(refusing);
  expect(clamping).toMatchObject({ projects: { maxItems: 500 }, pmids: { maxItems: 1000 } });
});

it('the shared failures are declared once, in the order of this list', () => {
  expect(UPSTREAM_ERRORS.map(({ reason }) => reason)).toEqual(
    NIH_FAILURES.map(({ reason }) => reason),
  );
});
