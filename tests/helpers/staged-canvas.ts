/**
 * @fileoverview A small canvas for the dataframe tools, whose every figure can be checked by eye.
 * @module tests/helpers/staged-canvas
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { centerRow, fundedRow, paidBy, subprojectRow } from '../fixtures/funded-rows.js';
import { award } from './award-rows.js';
import { openCall } from './calls.js';
import { fundingStore } from './canvas.js';

export const WHOLE = 'a'.repeat(12);
export const PARTIAL = 'b'.repeat(12);

/**
 * Seven rows of one complete cohort:
 *
 * | appl_id | fiscal_year | administering_ic | award_amount | paid by          |
 * |:--------|:------------|:-----------------|:-------------|:-----------------|
 * | 1001    | 2022        | NCI              | 100          | NCI              |
 * | 1002    | 2023        | NCI              | 200          | NCI 150, NIA 50  |
 * | 1003    | 2024        | NCI              | null         | nobody on record |
 * | 1004    | 2023        | NIA              | 400          | NIA              |
 * | 1005    | 2024        | NIA              | 800          | NIA              |
 * | 2001    | 2024        | NCI (a center)   | 1000         | NCI              |
 * | 2002    | 2024        | its subproject   | 600, inside the center's 1000   ||
 */
const ROWS = [
  fundedRow(1001, 100, { fiscal_year: 2022, is_active: false }),
  fundedRow(1002, 200, {
    agency_ic_fundings: [paidBy('NCI', 150), paidBy('NIA', 50)],
    fiscal_year: 2023,
  }),
  fundedRow(1003, null, { agency_ic_fundings: null, is_active: null, organization: null }),
  ...[
    { applId: 1004, amount: 400, year: 2023 },
    { applId: 1005, amount: 800, year: 2024 },
  ].map(({ amount, applId, year }) =>
    fundedRow(applId, amount, {
      agency_ic_admin: { abbreviation: 'NIA', code: 'AG', name: 'National Institute on Aging' },
      agency_ic_fundings: [paidBy('NIA', amount)],
      fiscal_year: year,
    }),
  ),
  centerRow(2001, 1000),
  subprojectRow(2002, 600),
].map((row) => award(row));

/** Stages the rows above and returns the id of their canvas. */
export async function stageSmallCanvas(): Promise<string> {
  const ctx = createMockContext();
  const canvas = await fundingStore().create(ctx);
  await fundingStore().merge(
    canvas,
    {
      cohort_id: WHOLE,
      filters: [{ filter: 'fiscal_years', values: ['2022', '2023', '2024'] }],
      matched_rows: 7,
      resumedFrom: null,
    },
    ROWS,
    openCall(),
  );
  return canvas.canvasId;
}

/** Adds a cohort of which one row in three has been read. */
export async function addPartialCohort(canvasId: string): Promise<void> {
  const ctx = createMockContext();
  const canvas = await fundingStore().open(canvasId, ctx);
  await fundingStore().merge(
    canvas,
    { cohort_id: PARTIAL, filters: [], matched_rows: 3, resumedFrom: null },
    [award(fundedRow(3001, 5))],
    openCall(),
  );
}
