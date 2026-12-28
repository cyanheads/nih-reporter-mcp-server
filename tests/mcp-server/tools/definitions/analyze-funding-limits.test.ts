/**
 * @fileoverview The largest cohorts an analysis takes, with a canvas and without one, and what it says about the
 * first one that is too large.
 * @module tests/mcp-server/tools/definitions/analyze-funding-limits.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { setCanvas } from '@/services/canvas-accessor.js';
import { fundedRows, paidBy } from '../../../fixtures/funded-rows.js';
import { award } from '../../../helpers/award-rows.js';
import { openCall } from '../../../helpers/calls.js';
import { fundingStore, liveCanvases, useCanvas } from '../../../helpers/canvas.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import { analyze, buildFundingTools, failureOf, rowsOf } from '../../../helpers/funding-tools.js';

useCanvas();
const nih = useFakeNih({ requestIntervalMs: 0 });
const { analyze: tool } = buildFundingTools();

const SPLIT =
  'Split it by fiscal_years, or by institute in agencies when a year is still too large or active_only is set, which excludes fiscal_years. Call nihreporter_analyze_funding once per slice with fact_limit 0 so that every slice is staged, starting without a canvas_id and passing the one it returns to each later call. The split is complete when staged.rows equals the matched_rows in this error.';
const NO_CANVAS =
  'This deployment can total at most 15,000 rows at once. Narrow fiscal_years, agencies, or activity_codes until each nihreporter_analyze_funding call fits, and report each result separately.';

const FY2024 = { fiscal_years: [2024] };
const offsets = () => nih.requests.map(({ body }) => body.offset);

describe('with a canvas', () => {
  it('a cohort of 15,000 rows is totalled whole', async () => {
    const rows = fundedRows(1001, 15_000, 10).map((row, index) =>
      // The 10,000th row of funders is one of two, and rows are read back 10,000 at a time.
      index === 9_999
        ? { ...row, agency_ic_fundings: [paidBy('NCI', 4), paidBy('NHLBI', 6)] }
        : row,
    );
    nih.projects(rows);
    // Three calls would have staged these 14,998 rows. Their only trace is on the canvas.
    const ctx = createMockContext();
    const canvas = await fundingStore().create(ctx);
    await fundingStore().merge(
      canvas,
      {
        // printf '%s' '{"exclude_subprojects":true,"fiscal_years":[2024]}' | shasum -a 256 | cut -c1-12
        cohort_id: 'a59aa05acaf0',
        filters: [{ filter: 'fiscal_years', values: ['2024'] }],
        matched_rows: 15_000,
        resumedFrom: null,
      },
      rows.slice(0, 14_998).map((row) => award(row)),
      openCall(),
    );

    const last = await analyze({
      ...FY2024,
      canvas_id: canvas.canvasId,
      group_by: ['funding_ic'],
    });
    expect(offsets()).toEqual([14_997]);
    expect(last).toMatchObject({
      cohort: { complete: true, matched_rows: 15_000, read_rows: 15_000 },
      staged: { rows: 15_000 },
      totals: { award_years: 15_000, total_award_amount: 150_000 },
    });
    expect(
      last.breakdowns[0]?.groups.map((g) => [g.key, g.award_years, g.total_award_amount]),
    ).toEqual([
      ['NCI', 15_000, 149_994],
      ['NHLBI', 1, 6],
    ]);
    expect(await rowsOf(canvas.canvasId, 'SELECT COUNT(*) AS n FROM award_year_ics')).toEqual([
      { n: '15001' },
    ]);
  });

  it('a cohort of 15,001 rows is refused after one page, with how to split it', async () => {
    nih.projects(fundedRows(1001, 15_001, 10));
    const error = await failureOf(tool, FY2024);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: {
        matched_rows: 15_001,
        reachable: 15_000,
        reason: 'cohort_too_large',
        recovery: { hint: SPLIT },
      },
    });
    // The hint sends the caller to matched_rows, so a client that sees only text needs the number too.
    expect(error.text).toContain('15001');
    expect(error.text).toContain('15000');
    expect(error.text).toContain(SPLIT);
    expect(offsets()).toEqual([0]);
    expect(liveCanvases()).toBe(0);
  });

  it('a cohort too large to add leaves the canvas it was meant for alone', async () => {
    nih.projects(fundedRows(1001, 2, 10));
    const first = await analyze({ ...FY2024, fact_limit: 0 });
    const canvas_id = String(first.staged?.canvas_id);
    nih.projects(fundedRows(1001, 15_001, 10));
    const error = await failureOf(tool, { canvas_id, fiscal_years: [2023] });
    expect(error.data).toMatchObject({ matched_rows: 15_001, reason: 'cohort_too_large' });
    expect(offsets()).toEqual([0, 0]);
    expect(await rowsOf(canvas_id, 'SELECT matched_rows, complete FROM cohorts')).toEqual([
      { matched_rows: 2, complete: true },
    ]);
  });
});

describe('without a canvas', () => {
  const off = buildFundingTools({ canvasEnabled: false });

  it('pages past the group cap without a canvas, even when amounts tie', async () => {
    setCanvas(undefined);
    nih.projects(
      fundedRows(1001, 501, 10).map((row, i) => ({
        ...row,
        opportunity_number: `PA-20-${100 + i}`,
      })),
    );
    const input = { ...FY2024, group_limit: 999, fact_limit: 0 };
    const first = await analyze({ ...input, group_by: ['opportunity_number'] }, { tools: off });
    expect(first.breakdowns[0]).toMatchObject({ group_count: 501, shown: 500, next_offset: 500 });
    expect(first.guidance).toContain('group_offset 500');
    expect(first.text).not.toContain('canvas_id');
    const last = await analyze(
      { ...input, group_by: ['opportunity_number'], group_offset: 500 },
      { tools: off },
    );
    expect(last.breakdowns[0]).toMatchObject({
      group_count: 501,
      shown: 1,
      next_offset: null,
      groups: [{ key: 'PA-20-600' }],
    });
    expect(last.truncated).toBe(false);
    expect(last.text).toContain('PA-20-600');
    expect(last.guidance).toBeNull();
  });

  it('a cohort of 15,000 rows is totalled, and nothing is said about staging', async () => {
    setCanvas(undefined);
    nih.projects(fundedRows(1001, 15_000, 10));
    const answer = await analyze(FY2024, { tools: off });
    expect(answer).toMatchObject({
      cohort: { complete: true, read_rows: 15_000 },
      guidance: null,
      staged: null,
      totals: { award_years: 15_000, total_award_amount: 150_000 },
    });
    expect(answer.notice).toBeUndefined();
  });

  it.each([
    { name: 'where the deployment has it turned off', tools: off },
    { name: 'where it was turned on and did not come up', tools: buildFundingTools() },
  ])('a cohort of 15,001 rows is refused after one page, $name', async ({ tools }) => {
    setCanvas(undefined);
    nih.projects(fundedRows(1001, 15_001, 10));
    const error = await failureOf(tools.analyze, FY2024);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: {
        matched_rows: 15_001,
        reachable: 15_000,
        reason: 'cohort_too_large',
        recovery: { hint: NO_CANVAS },
      },
    });
    expect(error.text).toContain('15001');
    expect(error.text).toContain(NO_CANVAS);
    expect(error.text).not.toMatch(/canvas_id|staged|dataframe/);
    expect(offsets()).toEqual([0]);
  });
});
