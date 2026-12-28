/**
 * @fileoverview Output schemas for totals, breakdowns, and award-year rows, each beside the function that
 * renders it. A renderer returns whole lines and ends with a blank one, so blocks can be laid end to end
 * without a table or list running into what follows.
 * @module mcp-server/tools/funding-output
 */

import { z } from '@cyanheads/mcp-ts-core';
import {
  type AwardAmountSpread,
  type Breakdown,
  DIMENSIONS,
  type FundingGroup,
  type FundingTotals,
} from '@/services/funding/aggregate-awards.js';
import { AWARD_YEAR_COLUMNS, type AwardYear, type Column } from '@/services/funding/award-row.js';
import { cell, NOT_REPORTED, table, usd } from './markdown-text.js';

const awardAmountSpreadSchema = z
  .object({
    min: z.number().describe('Lowest published award amount per award-year in nominal US dollars.'),
    p25: z
      .number()
      .describe('25th percentile of published award amounts per award-year in nominal US dollars.'),
    p75: z
      .number()
      .describe('75th percentile of published award amounts per award-year in nominal US dollars.'),
    max: z
      .number()
      .describe('Highest published award amount per award-year in nominal US dollars.'),
  })
  .nullable()
  .describe(
    'Spread of published amounts per award-year (lowest, 25th percentile, 75th percentile, highest) in nominal US dollars, or null when there is none.',
  ) satisfies z.ZodType<AwardAmountSpread | null>;

export const fundingTotalsSchema = z.object({
  award_years: z
    .number()
    .int()
    .describe('Award-years counted, where a supplement is an award-year of its own.'),
  subprojects_counted: z
    .number()
    .int()
    .describe(
      'How many of the counted award-years are subprojects standing in for a parent award that is not in the set.',
    ),
  projects: z.number().int().describe('Distinct projects among the counted award-years.'),
  total_award_amount: z
    .number()
    .nullable()
    .describe(
      'Sum of the published award amounts in nominal US dollars, or null when no counted award-year has one.',
    ),
  award_years_without_amount: z
    .number()
    .int()
    .describe(
      'Counted award-years for which NIH published no amount, so their money is missing from total_award_amount.',
    ),
  median_award_amount: z
    .number()
    .nullable()
    .describe(
      'Median published amount per award-year, not per project, in nominal US dollars, or null when there is none.',
    ),
  award_amount_spread: awardAmountSpreadSchema,
  multiyear_award_years: z
    .number()
    .int()
    .nullable()
    .describe(
      'Counted award-years that RePORTER flags as multi-year awards, whose one amount pays for the whole budget period and is booked in one fiscal year. Null when it flags none of the counted award-years either way, so 0 means that those it does flag are not. Some awards paid for several years carry no such flag.',
    ),
  multiyear_award_amount: z
    .number()
    .nullable()
    .describe(
      'Part of total_award_amount from those multi-year awards, in nominal US dollars, or null when none of them has a published amount.',
    ),
  multiyear_unknown_award_years: z
    .number()
    .int()
    .describe(
      "Counted award-years that RePORTER flags neither as multi-year awards nor as others, such as those before FY2010 and NIH's intramural projects.",
    ),
  active_award_years: z
    .number()
    .int()
    .describe('Counted award-years whose budget period has not ended, with or without an amount.'),
  active_award_amount: z
    .number()
    .nullable()
    .describe(
      'Sum of the published amounts of the active award-years in nominal US dollars, which is money already awarded and not what is left to spend, or null when none of them has an amount.',
    ),
  first_fiscal_year: z
    .number()
    .int()
    .nullable()
    .describe('Earliest fiscal year counted, or null when nothing was counted.'),
  last_fiscal_year: z
    .number()
    .int()
    .nullable()
    .describe('Latest fiscal year counted, or null when nothing was counted.'),
}) satisfies z.ZodType<FundingTotals>;

export const fundingGroupSchema = z
  .object({
    key: z
      .string()
      .nullable()
      .describe(
        'Value the group shares, or null for award-years that record none and for money RePORTER attributes to no funder.',
      ),
    label: z
      .string()
      .nullable()
      .describe('What the key stands for, or null when no name is known.'),
    award_years: z.number().int().describe('Award-years in the group.'),
    projects: z
      .number()
      .int()
      .describe(
        'Distinct projects in the group, each counted in every group it appears in, so these do not add up across groups.',
      ),
    award_years_without_amount: z
      .number()
      .int()
      .describe('Award-years in the group for which NIH published no amount.'),
    total_award_amount: z
      .number()
      .nullable()
      .describe(
        "Sum of the group's published amounts in nominal US dollars, or null when it has none.",
      ),
    median_award_amount: z
      .number()
      .nullable()
      .describe(
        "Median of the group's published amounts per award-year in nominal US dollars, or null when it has none.",
      ),
    award_amount_spread: awardAmountSpreadSchema.describe(
      "Spread of the group's published amounts per award-year (lowest, 25th percentile, 75th percentile, highest) in nominal US dollars, or null when it has none.",
    ),
    multiyear_award_years: z
      .number()
      .int()
      .nullable()
      .describe(
        'Award-years in the group that RePORTER flags as multi-year awards, or null when it flags none of the group either way.',
      ),
    multiyear_award_amount: z
      .number()
      .nullable()
      .describe(
        "Part of the group's total_award_amount from those multi-year awards, in nominal US dollars, or null when none of them has a published amount. By funding_ic it is what that funder paid.",
      ),
  })
  .describe('One group of award-years.') satisfies z.ZodType<FundingGroup>;

export const breakdownSchema = z
  .object({
    dimension: z.enum(DIMENSIONS).describe('What the award-years are grouped by.'),
    groups: z
      .array(fundingGroupSchema)
      .describe(
        'Groups with the largest total amount first, or fiscal years in ascending order within each page, latest years on the first page.',
      ),
    group_count: z.number().int().describe('Groups in the whole breakdown.'),
    shown: z.number().int().describe('Groups listed here.'),
    offset: z.number().int().describe('Zero-based group_offset requested for this page.'),
    next_offset: z
      .number()
      .int()
      .nullable()
      .describe(
        'Send as group_offset for the next page, or null when no groups remain in this breakdown.',
      ),
    counts_overlap: z
      .boolean()
      .describe(
        'True when an award-year is counted once under each of its funders, so award_years do not add up across groups although amounts do.',
      ),
  })
  .describe('Award-years grouped by one dimension.');

export type BreakdownOutput = z.infer<typeof breakdownSchema>;

/** Count from the latest year backwards, preserving chronological order within each page. */
export function limitBreakdown(breakdown: Breakdown, limit: number, offset = 0): BreakdownOutput {
  const { groups } = breakdown;
  const shown = Math.min(limit, Math.max(0, groups.length - offset));
  const start =
    breakdown.dimension === 'fiscal_year' ? Math.max(0, groups.length - offset - shown) : offset;
  return {
    ...breakdown,
    groups: groups.slice(start, start + shown),
    offset,
    next_offset: offset + shown < groups.length ? offset + shown : null,
    group_count: groups.length,
    shown,
  };
}

const VALUE_SCHEMAS = {
  BOOLEAN: z.boolean(),
  DATE: z.string(),
  DOUBLE: z.number(),
  INTEGER: z.number().int(),
  VARCHAR: z.string(),
} satisfies Record<Column['type'], z.ZodType>;

function columnSchema({ type, nullable, description }: Column): z.ZodType {
  const value = VALUE_SCHEMAS[type];
  return (nullable ? value.nullable() : value).describe(description);
}

type AwardYearShape = { [Name in keyof AwardYear]: z.ZodType<AwardYear[Name]> };

/** One award-year with the columns of the staged `award_years` table. */
export const awardRowSchema = z
  .object(
    Object.fromEntries(
      AWARD_YEAR_COLUMNS.map((column) => [column.name, columnSchema(column)]),
    ) as AwardYearShape,
  )
  .describe('One award-year.');

/** Totals as a list, one figure or pair of figures a line. */
export function renderTotals(totals: FundingTotals): string[] {
  return [
    `- **Award-years:** ${totals.award_years}, of which subprojects counted in place of a parent award: ${totals.subprojects_counted}`,
    `- **Projects:** ${totals.projects}`,
    `- **Fiscal years:** first ${totals.first_fiscal_year ?? NOT_REPORTED}, last ${totals.last_fiscal_year ?? NOT_REPORTED}`,
    `- **Total award amount:** ${usd(totals.total_award_amount)}`,
    `- **Award-years without a published amount:** ${totals.award_years_without_amount}`,
    `- **Median amount per award-year:** ${usd(totals.median_award_amount)}`,
    `- **Award amount spread:** ${renderSpread(totals.award_amount_spread)}`,
    `- **Multiyear award-years:** ${totals.multiyear_award_years ?? NOT_REPORTED}`,
    `- **Multiyear award amount:** ${usd(totals.multiyear_award_amount)}`,
    `- **Award-years with no multiyear flag:** ${totals.multiyear_unknown_award_years}`,
    `- **Active award-years:** ${totals.active_award_years}`,
    `- **Active award amount:** ${usd(totals.active_award_amount)}`,
    '',
  ];
}

function renderSpread(spread: AwardAmountSpread | null): string {
  if (spread === null) return NOT_REPORTED;
  return `25th to 75th percentile ${usd(spread.p25)} to ${usd(spread.p75)}; lowest to highest ${usd(spread.min)} to ${usd(spread.max)}`;
}

/** A breakdown as a table under a line that says how much of it is shown. */
export function renderBreakdown(breakdown: BreakdownOutput | Breakdown): string[] {
  const { dimension, groups, counts_overlap } = breakdown;
  const count =
    'shown' in breakdown
      ? `${breakdown.shown} of ${breakdown.group_count}`
      : `${groups.length} of ${groups.length}`;
  const page =
    'offset' in breakdown
      ? ` Offset: ${breakdown.offset}. Next offset: ${breakdown.next_offset ?? 'none'}.`
      : '';
  const overlap = counts_overlap
    ? 'yes, an award-year counts once under each of its funders'
    : 'no';
  return [
    `**By ${dimension}:** ${count} groups shown. Counts overlap: ${overlap}.${page}`,
    '',
    ...table(
      [
        'Key',
        'Label',
        'Award-years',
        'Projects',
        'Without amount',
        'Total amount',
        'Median amount',
        '25th to 75th percentile',
        'Lowest to highest',
        'Multiyear award-years',
        'Multiyear amount',
      ],
      groups.map((group) => [
        cell(group.key),
        group.label === null ? 'none' : cell(group.label),
        String(group.award_years),
        String(group.projects),
        String(group.award_years_without_amount),
        usd(group.total_award_amount),
        usd(group.median_award_amount),
        group.award_amount_spread === null
          ? NOT_REPORTED
          : `${usd(group.award_amount_spread.p25)} to ${usd(group.award_amount_spread.p75)}`,
        group.award_amount_spread === null
          ? NOT_REPORTED
          : `${usd(group.award_amount_spread.min)} to ${usd(group.award_amount_spread.max)}`,
        String(group.multiyear_award_years ?? NOT_REPORTED),
        usd(group.multiyear_award_amount),
      ]),
    ),
  ];
}

/** Award-years as one table under their column names. */
export function renderAwardRows(rows: readonly AwardYear[]): string[] {
  return table(
    AWARD_YEAR_COLUMNS.map((column) => column.name),
    rows.map((row) => AWARD_YEAR_COLUMNS.map((column) => awardCell(column, row[column.name]))),
  );
}

function awardCell(column: Column, value: boolean | number | string | null): string {
  if (typeof value === 'string') return cell(value);
  // Every DOUBLE column is a dollar amount.
  if (typeof value === 'number' && column.type === 'DOUBLE') return usd(value);
  return value === null ? NOT_REPORTED : String(value);
}
