/**
 * @fileoverview An analysis on a machine that DuckDB has no binary for. The canvas is turned on there, and only
 * the first use of it shows that it can't start.
 * @module tests/mcp-server/tools/definitions/analyze-funding-no-engine.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterAll, describe, expect, it } from 'vitest';
import { getCanvas } from '@/services/canvas-accessor.js';
import { fundedRows } from '../../../fixtures/funded-rows.js';
import { liveCanvases, spendCall, stopClock, useCanvas } from '../../../helpers/canvas.js';
import { pageOf, useFakeNih } from '../../../helpers/fake-nih.js';
import { analyze, buildFundingTools, failureOf } from '../../../helpers/funding-tools.js';

const { arch } = process;
// DuckDB picks its binary by this name when it is first loaded, which no import above does.
Object.defineProperty(process, 'arch', { value: 'riscv64' });
afterAll(() => {
  Object.defineProperty(process, 'arch', { value: arch });
});

useCanvas();
const nih = useFakeNih({ requestIntervalMs: 0 });
const tools = buildFundingTools();

const FY2024 = { fiscal_years: [2024] };
const HINT =
  'This deployment can total at most 15,000 rows at once. Narrow fiscal_years, agencies, or activity_codes until each nihreporter_analyze_funding call fits, and report each result separately.';

it('runs without the engine, or the rest of this file would prove nothing', async () => {
  expect(await getCanvas()?.healthCheck()).toBe(false);
});

describe('a cohort that one call can read', () => {
  it('is totalled, and says that its rows were not staged', async () => {
    nih.projects(fundedRows(1001, 12, 10));
    const answer = await analyze(FY2024);
    expect(answer).toMatchObject({
      cohort: { complete: true, read_rows: 12 },
      staged: null,
      totals: { award_years: 12, total_award_amount: 120 },
    });
    expect(answer.notice).toMatch(/^The rows weren't staged, because .*can't run a canvas/);
    // What failed is for the logs.
    expect(answer.text).not.toMatch(/duckdb|riscv64|binding/i);
    expect(liveCanvases()).toBe(0);
  });

  it('says nothing of staging when there was none to do', async () => {
    nih.projects(fundedRows(1001, 3, 10));
    expect((await analyze(FY2024)).notice).toBeUndefined();
  });
});

describe('a cohort that needs a canvas', () => {
  it('because it is too large is refused without a word about a canvas', async () => {
    nih.projects(fundedRows(1001, 15_001, 10));
    const error = await failureOf(tools.analyze, FY2024);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: {
        matched_rows: 15_001,
        reachable: 15_000,
        reason: 'cohort_too_large',
        recovery: { hint: HINT },
      },
    });
    expect(error.text).toContain(HINT);
    expect(error.text).not.toMatch(/duckdb|riscv64|binding|canvas_id/i);
    expect(nih.requests).toHaveLength(1);
  });

  it('because its read was cut short ends in what cut it short', async () => {
    stopClock();
    nih.projects((request) => {
      spendCall();
      return pageOf(fundedRows(1001, 600, 10), request);
    });
    const error = await failureOf(tools.analyze, FY2024);
    expect(error.data.reason).toBe('deadline_exceeded');
  });
});
