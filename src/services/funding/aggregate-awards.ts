/**
 * @fileoverview The one place award-years are totalled, so every tool that reports money follows the same
 * rules: each dollar once, a missing amount never read as zero, and an answer that doesn't depend on the
 * order the rows arrive in.
 * @module services/funding/aggregate-awards
 */

import { ACTIVITY_CODE_BY_CODE } from '@/data/activity-codes.js';
import { AWARD_TYPE_BY_CODE } from '@/data/award-types.js';
import { FUNDING_MECHANISMS } from '@/data/funding-mechanisms.js';
import { ICS_BY_ABBREVIATION } from '@/data/ics.js';
import { ORGANIZATION_TYPE_BY_CODE } from '@/data/organization-types.js';
import { US_STATE_BY_CODE } from '@/data/us-states.js';
import type { AwardRow } from './award-row.js';

/** What a breakdown can group by. */
export const DIMENSIONS = [
  'fiscal_year',
  'administering_ic',
  'funding_ic',
  'activity_code',
  'award_type',
  'funding_mechanism',
  'study_section',
  'opportunity_number',
  'organization',
  'organization_type',
  'department',
  'org_state',
  'org_country',
] as const;

export type Dimension = (typeof DIMENSIONS)[number];

/**
 * The multi-year awards among some award-years, whose one amount pays for several years. The count is null when
 * RePORTER flags none of the award-years either way, since 0 would claim that there are none.
 */
interface MultiyearFigures {
  multiyear_award_amount: number | null;
  multiyear_award_years: number | null;
}

/** Spread of published amounts per award-year in nominal US dollars (R type 7 linear interpolation). */
export interface AwardAmountSpread {
  max: number;
  min: number;
  p25: number;
  p75: number;
}

/** Figures over a whole set of award-years. An amount is null, never 0, when no row carries one. */
export interface FundingTotals extends MultiyearFigures {
  active_award_amount: number | null;
  active_award_years: number;
  award_amount_spread: AwardAmountSpread | null;
  award_years: number;
  award_years_without_amount: number;
  first_fiscal_year: number | null;
  last_fiscal_year: number | null;
  median_award_amount: number | null;
  /** Award-years that RePORTER flags neither way. */
  multiyear_unknown_award_years: number;
  projects: number;
  subprojects_counted: number;
  total_award_amount: number | null;
}

/** The award-years that share one value of a dimension. A null `key` holds the rows with no value. */
export interface FundingGroup extends MultiyearFigures {
  award_amount_spread: AwardAmountSpread | null;
  award_years: number;
  award_years_without_amount: number;
  key: string | null;
  label: string | null;
  median_award_amount: number | null;
  projects: number;
  total_award_amount: number | null;
}

/** Every group of one dimension, uncut and in order. */
export interface Breakdown {
  /** True when one award-year can be in several groups, so `award_years` don't add up across them. */
  counts_overlap: boolean;
  dimension: Dimension;
  groups: FundingGroup[];
}

/** What an award-year adds to a set: its amount, or the part of it that one funder paid, and its flag. */
type Share = Pick<AwardRow, 'award_amount' | 'is_multiyear'>;

interface DimensionRule {
  key(row: AwardRow): string | null;
  /** What the key stands for, read from one row of its group. The latest row that has a label gives the group's. */
  label?(row: AwardRow): string | null;
}

const MECHANISM_NAME_BY_ROW_TEXT: ReadonlyMap<string | null, string> = new Map(
  FUNDING_MECHANISMS.map((mechanism) => [mechanism.rowText, mechanism.name]),
);

const icName = (abbreviation: string | null): string | null =>
  abbreviation === null ? null : (ICS_BY_ABBREVIATION.get(abbreviation)?.[0]?.name ?? null);

/** `funding_ic` isn't here: it splits an award-year between groups, which {@link sharesByFunder} does. */
const RULES: Record<Exclude<Dimension, 'funding_ic'>, DimensionRule> = {
  fiscal_year: { key: (row) => String(row.fiscal_year) },
  administering_ic: {
    key: (row) => row.administering_ic,
    label: (row) => icName(row.administering_ic),
  },
  activity_code: {
    key: (row) => row.activity_code,
    label: (row) => ACTIVITY_CODE_BY_CODE.get(row.activity_code ?? '')?.title ?? null,
  },
  award_type: {
    key: (row) => row.award_type,
    label: (row) => AWARD_TYPE_BY_CODE.get(row.award_type ?? '')?.name ?? null,
  },
  funding_mechanism: {
    key: (row) => row.funding_mechanism,
    label: (row) => MECHANISM_NAME_BY_ROW_TEXT.get(row.funding_mechanism) ?? null,
  },
  study_section: {
    key: (row) => row.study_section,
    // A code that starts with Z covers many one-off panels, so no single row's name describes it.
    label: (row) =>
      row.study_section?.startsWith('Z') ? 'Special Emphasis Panel' : row.study_section_name,
  },
  opportunity_number: { key: (row) => row.opportunity_number },
  organization: {
    key: (row) => row.org_ipf_code ?? row.org_name,
    label: (row) => row.org_name,
  },
  organization_type: {
    key: (row) => row.org_type_code,
    // Not the name on the row, which is one of the many schools and institutions that share a code.
    label: (row) => ORGANIZATION_TYPE_BY_CODE.get(row.org_type_code ?? '')?.name ?? null,
  },
  department: { key: (row) => row.org_department },
  org_state: {
    key: (row) => row.org_state,
    label: (row) => US_STATE_BY_CODE.get(row.org_state ?? '')?.name ?? null,
  },
  org_country: { key: (row) => row.org_country },
};

/**
 * The award-years that count: every parent award, and a subproject only when no parent with its
 * `project_num` is in `rows`, since the parent's amount already covers it.
 */
export function countedApplIds(rows: readonly AwardRow[]): Set<number> {
  const parents = new Set(
    rows.filter((row) => row.subproject_id === null).map((row) => row.project_num),
  );
  return new Set(
    rows
      .filter(
        (row) =>
          row.subproject_id === null || row.project_num === null || !parents.has(row.project_num),
      )
      .map((row) => row.appl_id),
  );
}

/** Totals `rows` and breaks them down by each of `dimensions`, applying the subproject rule to the set as given. */
export function aggregateAwards(
  rows: readonly AwardRow[],
  dimensions: readonly Dimension[],
): { breakdowns: Breakdown[]; totals: FundingTotals } {
  const counted = countedRows(rows);
  return {
    totals: totalsOf(counted),
    breakdowns: dimensions.map((dimension) => ({
      dimension,
      groups: groupsOf(counted, dimension),
      counts_overlap: dimension === 'funding_ic',
    })),
  };
}

/** One row per counted award-year in `appl_id` order, which everything after this relies on to give one answer. */
function countedRows(rows: readonly AwardRow[]): AwardRow[] {
  const counted = countedApplIds(rows);
  const byApplId = new Map<number, AwardRow>();
  for (const row of rows) {
    if (!counted.has(row.appl_id)) continue;
    const held = byApplId.get(row.appl_id);
    // NIH revises rows in place, so two reads of one can differ. Which is newer isn't known here, and keeping
    // whichever came last would make the totals depend on arrival order.
    if (held === undefined || JSON.stringify(row) > JSON.stringify(held)) {
      byApplId.set(row.appl_id, row);
    }
  }
  return [...byApplId.values()].sort((a, b) => a.appl_id - b.appl_id);
}

function totalsOf(rows: readonly AwardRow[]): FundingTotals {
  const active = rows.filter((row) => row.is_active === true);
  const amounts = publishedAmounts(rows).sort((a, b) => a - b);
  const years = rows.map((row) => row.fiscal_year).sort((a, b) => a - b);
  return {
    award_years: rows.length,
    subprojects_counted: rows.filter((row) => row.subproject_id !== null).length,
    projects: new Set(rows.map((row) => row.project_key)).size,
    total_award_amount: sum(amounts),
    award_years_without_amount: rows.length - amounts.length,
    median_award_amount: median(amounts),
    award_amount_spread: spreadOf(amounts),
    ...multiyearFigures(rows),
    multiyear_unknown_award_years: rows.filter((row) => row.is_multiyear === null).length,
    active_award_years: active.length,
    active_award_amount: sum(publishedAmounts(active)),
    first_fiscal_year: years[0] ?? null,
    last_fiscal_year: years.at(-1) ?? null,
  };
}

/** `rows` must be in `appl_id` order, so that a tie on the latest year always goes to the same row. */
function groupsOf(rows: readonly AwardRow[], dimension: Dimension): FundingGroup[] {
  const tallies = new Map<
    string | null,
    { label: string | null; labelYear: number; projects: Set<string>; shares: Share[] }
  >();

  for (const row of rows) {
    for (const { key, label, award_amount } of sharesOf(row, dimension)) {
      let tally = tallies.get(key);
      if (tally === undefined) {
        tally = { label: null, labelYear: 0, projects: new Set(), shares: [] };
        tallies.set(key, tally);
      }
      tally.projects.add(row.project_key);
      tally.shares.push({ award_amount, is_multiyear: row.is_multiyear });
      if (key !== null && label !== null && row.fiscal_year >= tally.labelYear) {
        tally.label = label;
        tally.labelYear = row.fiscal_year;
      }
    }
  }

  const groups = Array.from(tallies, ([key, { label, projects, shares }]) => {
    const amounts = publishedAmounts(shares).sort((a, b) => a - b);
    return {
      key,
      label,
      award_years: shares.length,
      projects: projects.size,
      award_years_without_amount: shares.length - amounts.length,
      total_award_amount: sum(amounts),
      median_award_amount: median(amounts),
      award_amount_spread: spreadOf(amounts),
      ...multiyearFigures(shares),
    };
  });
  return groups.sort(
    dimension === 'fiscal_year'
      ? (a, b) => compareKeys(a.key, b.key)
      : (a, b) =>
          compareAmounts(a.total_award_amount, b.total_award_amount) ||
          b.award_years - a.award_years ||
          compareKeys(a.key, b.key),
  );
}

/** The groups one award-year belongs to, with the part of its amount that goes to each. */
function sharesOf(
  row: AwardRow,
  dimension: Dimension,
): { award_amount: number | null; key: string | null; label: string | null }[] {
  if (dimension === 'funding_ic') {
    return Array.from(sharesByFunder(row), ([ic, award_amount]) => ({
      key: ic,
      label: icName(ic),
      award_amount,
    }));
  }
  const rule = RULES[dimension];
  return [{ key: rule.key(row), label: rule.label?.(row) ?? null, award_amount: row.award_amount }];
}

/**
 * Splits an award's amount between its funders, with what the source doesn't attribute under null. The parts
 * always add up to `award_amount`: when that is null, so is every part.
 */
function sharesByFunder(row: AwardRow): Map<string | null, number | null> {
  const shares = new Map<string | null, number | null>();
  const add = (ic: string | null, amount: number | null): void => {
    const held = shares.get(ic) ?? null;
    shares.set(ic, amount === null ? held : (held ?? 0) + amount);
  };

  let unattributed = row.award_amount;
  for (const funder of row.funders) {
    const amount = unattributed === null ? null : funder.amount;
    add(funder.ic, amount);
    if (unattributed !== null) unattributed -= amount ?? 0;
  }
  if (shares.size === 0 || unattributed) add(null, unattributed);
  return shares;
}

function multiyearFigures(shares: readonly Share[]): MultiyearFigures {
  const flagged = shares.filter((share) => share.is_multiyear === true);
  const isKnown = shares.some((share) => share.is_multiyear !== null);
  return {
    multiyear_award_years: isKnown ? flagged.length : null,
    multiyear_award_amount: sum(publishedAmounts(flagged)),
  };
}

function publishedAmounts(shares: readonly Share[]): number[] {
  return shares.map((share) => share.award_amount).filter((amount) => amount !== null);
}

function sum(amounts: readonly number[]): number | null {
  return amounts.length === 0 ? null : amounts.reduce((total, amount) => total + amount, 0);
}

function quantile(sorted: readonly number[], p: number): number {
  const pos = p * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const lower = sorted[lo] as number;
  const upper = sorted[hi] as number;
  return lo === hi ? lower : lower + (pos - lo) * (upper - lower);
}

function median(sorted: readonly number[]): number | null {
  return sorted.length === 0 ? null : quantile(sorted, 0.5);
}

function spreadOf(sorted: readonly number[]): AwardAmountSpread | null {
  const min = sorted[0];
  const max = sorted.at(-1);
  if (min === undefined || max === undefined) return null;
  return {
    min,
    p25: quantile(sorted, 0.25),
    p75: quantile(sorted, 0.75),
    max,
  };
}

/** Largest first, nulls last. */
function compareAmounts(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

/** By code unit rather than locale, so the order is the same on every machine. Null last. */
function compareKeys(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}
