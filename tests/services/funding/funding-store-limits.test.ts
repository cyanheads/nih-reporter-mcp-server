/**
 * @fileoverview How much one canvas takes: 100,000 rows, and 200,000 between its cohorts. One canvas is filled
 * once for the whole file, which works because a refusal writes nothing.
 * @module tests/services/funding/funding-store-limits.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AwardRow } from '@/services/funding/award-row.js';
import { fundedRow } from '../../fixtures/funded-rows.js';
import { award } from '../../helpers/award-rows.js';
import { openCall } from '../../helpers/calls.js';
import { fundingStore, recordWrites, useCanvas } from '../../helpers/canvas.js';
import { rejectionOf } from '../../helpers/fake-clock.js';
import { useFakeNih } from '../../helpers/fake-nih.js';
import { buildFundingTools, CLAMP_MODES, failureOf, rowsOf } from '../../helpers/funding-tools.js';

useCanvas({ shared: true });
const nih = useFakeNih({ requestIntervalMs: 0 });

const FULL_HINT =
  'Start a new canvas by omitting canvas_id, or narrow the cohort. Staged rows stay available to nihreporter_dataframe_query.';

const ctx = createMockContext();

/** $1 each and no funder, so that filling the canvas takes no longer than it has to. */
const template: AwardRow = { ...award(fundedRow(1, 1)), funders: [] };
const dollarRows = (from: number, count: number): AwardRow[] =>
  Array.from({ length: count }, (_, index) => ({ ...template, appl_id: from + index }));

const whole = (letter: string, matched_rows: number) => ({
  cohort_id: letter.repeat(12),
  filters: [],
  matched_rows,
  resumedFrom: null,
});

let canvas: Awaited<ReturnType<ReturnType<typeof fundingStore>['create']>>;

beforeAll(async () => {
  canvas = await fundingStore().create(ctx);
  const filled = await fundingStore().merge(
    canvas,
    whole('a', 100_000),
    dollarRows(1, 100_000),
    openCall(),
  );
  // The last row that fits is in.
  expect(filled.rows.size).toBe(100_000);
});

/** What the canvas holds, as a caller sees it. */
const contents = () =>
  rowsOf(
    canvas.canvasId,
    'SELECT (SELECT COUNT(*) FROM award_years) AS counted, (SELECT SUM(award_amount) FROM award_years) AS dollars, (SELECT COUNT(*) FROM cohort_members) AS members, (SELECT COUNT(*) FROM cohorts) AS cohorts',
  );

describe('a canvas with 100,000 rows', () => {
  it('refuses one more with the way out on both surfaces, and writes nothing', async () => {
    nih.projects([fundedRow(100_001, 1)]);
    const writes = recordWrites();
    const error = await failureOf(buildFundingTools().analyze, {
      canvas_id: canvas.canvasId,
      fiscal_years: [2024],
    });
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: {
        limit: 100_000,
        reason: 'canvas_full',
        recovery: { hint: FULL_HINT },
        staged_rows: 100_000,
      },
    });
    expect(error.message).toMatch(/100001 rows.*at most 100000/);
    expect(error.text).toContain(error.message);
    expect(error.text).toContain(FULL_HINT);
    expect(writes).toEqual([]);
    expect(await contents()).toEqual([
      { cohorts: '1', counted: '100000', dollars: 100_000, members: '100000' },
    ]);
  });
});

describe.each(CLAMP_MODES)('canvas_full while $mode', ({ clampLimits }) => {
  toolContractSuite(buildFundingTools({ clampLimits }).analyze, {
    success: [],
    errors: [
      {
        name: 'refuses a cohort that does not fit',
        input: {
          // Known only once the canvas is there.
          get canvas_id() {
            nih.projects([fundedRow(100_001, 1)]);
            return canvas.canvasId;
          },
          fiscal_years: [2024],
        },
        code: JsonRpcErrorCode.ValidationError,
        reason: 'canvas_full',
      },
    ],
  });
});

describe('two cohorts over the same 100,000 rows', () => {
  beforeAll(async () => {
    // The last one that fits: 200,000 rows between them, and none that the canvas didn't have.
    await fundingStore().merge(canvas, whole('b', 100_000), dollarRows(1, 100_000), openCall());
  });

  it('leave no room for another row in a third, which is refused with nothing written', async () => {
    const held = await contents();
    expect(held).toEqual([
      { cohorts: '2', counted: '100000', dollars: 100_000, members: '200000' },
    ]);

    const writes = recordWrites();
    const error = await rejectionOf(
      fundingStore().merge(canvas, whole('c', 1), dollarRows(1, 1), openCall()),
    );
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { limit: 200_000, reason: 'canvas_full' },
    });
    expect(error.message).toMatch(/200001 rows between them.*at most 200000/);
    expect(writes).toEqual([]);
    expect(await contents()).toEqual(held);
  });
});

describe('a canvas with 100 cohorts', () => {
  it('takes no other, though none of them has a row, and still takes one it has', async () => {
    const store = fundingStore();
    const crowded = await store.create(ctx);
    const empty = (index: number) => ({
      ...whole('c', 0),
      cohort_id: index.toString(16).padStart(12, '0'),
    });
    for (let index = 0; index < 100; index++) {
      await store.merge(crowded, empty(index), [], openCall());
    }
    const error = await rejectionOf(store.merge(crowded, empty(100), [], openCall()));
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { limit: 100, reason: 'canvas_full' },
    });
    expect(error.message).toMatch(/already holds 100 cohorts/);
    expect((await store.merge(crowded, empty(7), [], openCall())).cohorts.size).toBe(100);
  });
});
