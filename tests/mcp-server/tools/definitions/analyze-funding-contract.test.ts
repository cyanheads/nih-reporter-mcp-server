/**
 * @fileoverview The analysis under the framework's contract suite: an answer and every declared error, while counts
 * are clamped and while they are refused, with the canvas on and off. `canvas_full` needs a full canvas, and is in
 * `tests/services/funding/funding-store-limits.test.ts`.
 * @module tests/mcp-server/tools/definitions/analyze-funding-contract.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { beforeEach, describe, expect, it } from 'vitest';
import { setCanvas } from '@/services/canvas-accessor.js';
import { getReporterService } from '@/services/reporter/reporter-service.js';
import { fundedRow, fundedRows } from '../../../fixtures/funded-rows.js';
import { openCall } from '../../../helpers/calls.js';
import { spendCall, stopClock, useCanvas } from '../../../helpers/canvas.js';
import { pageOf, useFakeNih } from '../../../helpers/fake-nih.js';
import {
  analyze,
  buildFundingTools,
  CLAMP_MODES,
  failureOf,
} from '../../../helpers/funding-tools.js';

useCanvas();
const nih = useFakeNih({ requestIntervalMs: 0 });

const { ValidationError, RateLimited, Timeout, ServiceUnavailable, SerializationError } =
  JsonRpcErrorCode;

const FY2024 = { fiscal_years: [2024] };

/** Declared reasons that need nothing but an answer from NIH to come about. */
const BY_INPUT = [
  { reason: 'no_filters', code: ValidationError, input: {} },
  { reason: 'unknown_code', code: ValidationError, input: { agencies: ['ZZZ'] } },
  { reason: 'ambiguous_code', code: ValidationError, input: { agencies: ['CB'] } },
  {
    reason: 'too_many_unlisted_codes',
    code: ValidationError,
    input: { activity_codes: ['QQ1', 'QQ2', 'QQ3', 'QQ4', 'QQ5', 'QQ6'] },
  },
  {
    reason: 'invalid_identifier',
    code: ValidationError,
    input: { project_nums: ['233-03-0034-10'] },
  },
  {
    reason: 'ambiguous_identifier',
    code: ValidationError,
    input: { project_nums: ['CA001001'] },
  },
  { reason: 'conflicting_filters', code: ValidationError, input: { active_only: true, ...FY2024 } },
  { reason: 'invalid_text', code: ValidationError, input: { text: 'tidal NOT marsh' } },
  {
    reason: 'invalid_filter',
    code: ValidationError,
    input: { opportunity_numbers: ['***'] },
  },
  {
    reason: 'invalid_range',
    code: ValidationError,
    input: { award_amount_max: 1, award_amount_min: 2 },
  },
];

/** Declared reasons that lie with NIH, and what makes each come about. */
const BY_UPSTREAM = [
  {
    reason: 'upstream_refused',
    code: RateLimited,
    arrange: () => nih.projects(() => ({ status: 429 })),
  },
  {
    reason: 'deadline_exceeded',
    code: Timeout,
    arrange: () => {
      stopClock();
      nih.projects((request) => {
        spendCall();
        return pageOf(fundedRows(1001, 1, 10), request);
      });
    },
    input: { study_sections: ['QQQQ'] },
  },
  {
    reason: 'upstream_unavailable',
    code: ServiceUnavailable,
    // It says that there are rows and then has none, past the cache too.
    arrange: () => nih.projects(() => ({ body: { meta: { total: 3 }, results: [] } })),
  },
  {
    reason: 'upstream_rejected',
    code: ValidationError,
    arrange: () => nih.projects(() => ({ status: 400, body: { message: 'Not a valid request.' } })),
  },
  {
    reason: 'unexpected_response',
    code: SerializationError,
    arrange: () => nih.projects(() => ({ body: { rows: 3 } })),
  },
  {
    reason: 'queue_full',
    code: RateLimited,
    arrange: () => {
      nih.projects(() => ({ delayMs: Number.POSITIVE_INFINITY }));
      for (let year = 1985; year < 1985 + 34; year++) {
        getReporterService()
          .searchProjects({ criteria: { fiscal_years: [year] }, fields: [], limit: 1 }, openCall())
          .catch(() => {
            // Ended with the service.
          });
      }
    },
  },
];

const MODES = CLAMP_MODES.flatMap(({ clampLimits, mode }) => [
  { canvasEnabled: true, clampLimits, mode: `${mode}, with a canvas` },
  { canvasEnabled: false, clampLimits, mode: `${mode}, without one` },
]);

describe.each(MODES)('$mode', ({ canvasEnabled, clampLimits }) => {
  const tools = buildFundingTools({ canvasEnabled, clampLimits });

  beforeEach(() => {
    if (!canvasEnabled) setCanvas(undefined);
    nih.projects((request) => {
      const { agencies, project_nums } = request.body.criteria;
      // Codes that no table lists have no award either.
      if (agencies) return pageOf([], request);
      const rows = fundedRows(1001, 12, 10);
      if (project_nums) rows.push(fundedRow(1013, 10, { core_project_num: 'K99CA001001' }));
      return pageOf(rows, request);
    });
  });

  toolContractSuite(tools.analyze, {
    success: [
      {
        name: 'totals a cohort',
        input: { ...FY2024, group_by: ['fiscal_year', 'organization'] },
        expected: { guidance: null, truncated: true },
        assert: ({ content, structuredContent }) => {
          expect(structuredContent).toMatchObject({
            clamped: [],
            staged: canvasEnabled ? { rows: 12 } : null,
            totals: { award_years: 12, total_award_amount: 120 },
          });
          expect(content[0]).toMatchObject({ text: expect.stringContaining('$120') });
        },
      },
    ],
    errors: BY_INPUT.map(({ code, input, reason }) => ({ code, input, name: reason, reason })),
  });

  describe.each(BY_UPSTREAM)(
    'when NIH brings about $reason',
    ({ arrange, code, input, reason }) => {
      beforeEach(arrange);
      toolContractSuite(tools.analyze, {
        success: [],
        errors: [{ code, input: input ?? FY2024, name: reason, reason }],
      });
    },
  );

  describe('when the cohort is too large', () => {
    beforeEach(() => {
      nih.projects(fundedRows(1001, 15_001, 10));
    });
    toolContractSuite(tools.analyze, {
      success: [],
      errors: [
        {
          code: ValidationError,
          input: FY2024,
          name: 'cohort_too_large',
          reason: 'cohort_too_large',
        },
      ],
    });
  });

  it('declares each reason it can end in, and the canvas ones only beside a canvas', () => {
    const always = [...BY_INPUT, ...BY_UPSTREAM].map(({ reason }) => reason);
    const canvasOnly = ['canvas_busy', 'canvas_full', 'canvas_not_found'];
    expect(tools.analyze.errors?.map(({ reason }) => reason).toSorted()).toEqual(
      [...always, 'cohort_too_large', ...(canvasEnabled ? canvasOnly : [])].toSorted(),
    );
  });

  it.each([
    {
      reason: 'invalid_identifier',
      input: { project_nums: ['R01CA900001 R01CA900002'] },
      recovery:
        'Send grant numbers such as R01CA240638 or base contract numbers such as HHSN272201400008C or 75N93019C00051, one to an entry. For a full contract modification number or an appl_id use nihreporter_get_project.',
    },
    {
      reason: 'ambiguous_identifier',
      input: { project_nums: ['CA001001'] },
      recovery:
        'Put the grant you mean in its place, or every grant this error lists, and call nihreporter_analyze_funding again. nihreporter_get_project with the short number shows what each one is.',
    },
    {
      reason: 'invalid_filter',
      input: { org_names: ['*'] },
      recovery:
        'Send a name or opportunity number with letters or digits, such as "Mayo" or "PAR-21-035", and call nihreporter_analyze_funding again.',
    },
  ])('says the way out of $reason', async ({ input, reason, recovery }) => {
    const { data, message, text } = await failureOf(tools.analyze, input);
    expect(data).toMatchObject({ reason, recovery: { hint: recovery } });
    expect(text).toContain(message);
    expect(text).toContain(recovery);
  });

  it.each([-1, 0.5])('refuses group_offset %s before reading the cohort', async (group_offset) => {
    const error = await failureOf(tools.analyze, { ...FY2024, group_offset });
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.text).toContain('group_offset');
    expect(nih.requests).toHaveLength(0);
  });

  it('serves or refuses a count above its cap', async () => {
    const input = { ...FY2024, group_limit: 501 };
    if (clampLimits) {
      expect((await analyze(input, { tools })).clamped).toEqual([
        { applied: 500, input: 'group_limit', requested: 501 },
      ]);
    } else {
      const error = await failureOf(tools.analyze, input);
      expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(error.message).toContain('group_limit');
    }
  });
});

describe.each(CLAMP_MODES)('canvas errors while $mode', ({ clampLimits }) => {
  const { analyze: tool } = buildFundingTools({ clampLimits });

  toolContractSuite(tool, {
    success: [],
    errors: [
      {
        code: JsonRpcErrorCode.NotFound,
        input: { ...FY2024, canvas_id: 'AAAAAAAAAA' },
        name: 'canvas_not_found',
        reason: 'canvas_not_found',
      },
    ],
  });
});
