/**
 * @fileoverview A deployment whose operator lets a canvas return only seven rows at once. A query is cut there, and
 * the server's own reads, which go through the same door, still come back whole.
 * @module tests/mcp-server/tools/definitions/dataframe-lowered-row-limit.test
 */

import { config } from '@cyanheads/mcp-ts-core/config';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { fundedRow, fundedRows, paidBy } from '../../../fixtures/funded-rows.js';
import { award } from '../../../helpers/award-rows.js';
import { openCall } from '../../../helpers/calls.js';
import { fundingStore, useCanvas } from '../../../helpers/canvas.js';
import { buildFundingTools, CLAMP_MODES, runSql } from '../../../helpers/funding-tools.js';

// The settings are read when the framework is imported, which happens after this.
vi.hoisted(() => {
  process.env.CANVAS_DEFAULT_ROW_LIMIT = '7';
});

useCanvas();

it('runs with the lowered limit', () => {
  expect(config.canvas.defaultRowLimit).toBe(7);
});

describe.each(CLAMP_MODES)('row_limit while $mode', ({ clampLimits }) => {
  const { query } = buildFundingTools({ clampLimits });

  it.each([
    { row_limit: undefined, requested: 100, applied: 7 },
    { row_limit: 8, requested: 8, applied: 7 },
    { row_limit: 10_000, requested: 10_000, applied: 7 },
  ])('of $row_limit is served as 7, and reported', async ({ applied, requested, row_limit }) => {
    const canvas = await fundingStore().create(createMockContext());
    const answer = await runSql(canvas.canvasId, 'SELECT range AS i FROM range(9)', row_limit, {
      query,
    });
    expect(answer).toMatchObject({
      clamped: [{ applied, input: 'row_limit', requested }],
      row_count: 7,
      truncated: true,
    });
    expect(answer.notice).toMatch(/first 7 rows/);
    expect(answer.text).toContain(`row_limit: ${requested} requested, 7 applied`);
  });

  it('of 7 is served as asked', async () => {
    const canvas = await fundingStore().create(createMockContext());
    const answer = await runSql(canvas.canvasId, 'SELECT range AS i FROM range(7)', 7, { query });
    expect(answer).toMatchObject({ clamped: [], row_count: 7, truncated: false });
  });
});

describe('cohorts read back seven rows at a time', () => {
  it('lose nothing at any page edge', async () => {
    const store = fundingStore();
    const ctx = createMockContext();
    const canvas = await store.create(ctx);
    // Nine cohorts of eight rows, each sharing its last row with the next one's first. Every award has two
    // funders, and $3 in all, so a page of seven ends in the middle of one.
    const ids = [...'123456789'].map((digit) => digit.repeat(12));
    for (const [index, cohort_id] of ids.entries()) {
      const rows = fundedRows(1001 + index * 7, 8, 3, {
        agency_ic_fundings: [paidBy('NCI', 1), paidBy('NHLBI', 2)],
      }).map((row) => award(row));
      await store.merge(
        canvas,
        { cohort_id, filters: [], matched_rows: 8, resumedFrom: null },
        rows,
        openCall(),
      );
    }

    const { cohorts, members, rows } = await store.load(canvas, openCall());
    expect([...cohorts.keys()]).toEqual(ids);
    expect([...members.values()].map((list) => list.length)).toEqual([8, 8, 8, 8, 8, 8, 8, 8, 8]);
    expect(members.get(ids[8] ?? '')).toEqual([1057, 1058, 1059, 1060, 1061, 1062, 1063, 1064]);
    expect(rows.size).toBe(64);
    for (const { funders } of rows.values()) {
      expect(funders).toEqual([
        { amount: 1, ic: 'NCI', ic_code: 'CA' },
        { amount: 2, ic: 'NHLBI', ic_code: 'HL' },
      ]);
    }
  });

  it('come back whole when the last page is a full one', async () => {
    const store = fundingStore();
    const ctx = createMockContext();
    const canvas = await store.create(ctx);
    await store.merge(
      canvas,
      { cohort_id: 'a'.repeat(12), filters: [], matched_rows: 14, resumedFrom: null },
      Array.from({ length: 14 }, (_, index) => award(fundedRow(1001 + index, 1))),
      openCall(),
    );
    expect((await store.load(canvas, openCall())).rows.size).toBe(14);
  });
});
