/**
 * @fileoverview How RePORTER reads funding opportunity numbers: space normalization and splitting,
 * punctuation-only filter validation, linear-time substring and `*` wildcard matching, and values that match
 * several numbers or only part of one.
 * @module mcp-server/tools/opportunity-numbers
 */

import type { ProjectFilters } from './project-filters.js';

/** Any letter or digit. A filter value without one matches nearly everything or nothing. */
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** Leading letter, hyphenated alphanumeric prefix, then numeric serial after the last hyphen. */
const WHOLE_OPPORTUNITY_HEAD = /^[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*$/;
const WHOLE_OPPORTUNITY_SERIAL = /^\d+$/;

/** Whether a filter entry contains at least one letter or digit. */
export function hasFilterText(value: string): boolean {
  return HAS_LETTER_OR_DIGIT.test(value);
}

/** Whether `token` has the shape of one whole opportunity number (e.g. `PAR-21-035`, `RFA-CA-21-001`, `CA98-013`). */
function isWholeOpportunityNumber(token: string): boolean {
  const lastDash = token.lastIndexOf('-');
  if (lastDash <= 0 || lastDash === token.length - 1) return false;
  return (
    WHOLE_OPPORTUNITY_HEAD.test(token.slice(0, lastDash)) &&
    WHOLE_OPPORTUNITY_SERIAL.test(token.slice(lastDash + 1))
  );
}

export interface NormalizedOpportunity {
  kind: 'joined' | 'split' | 'unchanged';
  values: string[];
}

/**
 * Normalizes whitespace in one `opportunity_numbers` entry before sending it to RePORTER, which otherwise splits
 * on spaces as OR. Space-separated whole numbers are split into separate entries; space/hyphen-separated parts of
 * one number are joined with hyphens. Entries without whitespace pass through unchanged.
 */
export function normalizeOpportunityNumber(value: string): NormalizedOpportunity {
  const trimmed = value.trim();
  if (!/\s/.test(trimmed)) return { kind: 'unchanged', values: [trimmed] };

  const parts = trimmed.split(/\s+/);
  if (parts.length > 1 && parts.every(isWholeOpportunityNumber)) {
    return { kind: 'split', values: [...new Set(parts)] };
  }

  const joined = trimmed.replace(/[\s-]+/g, '-');
  return { kind: 'joined', values: [joined] };
}

/**
 * Whether `actual` matches `pattern` under RePORTER's case-insensitive substring and `*` wildcard rule.
 * Splits on runs of `*` and scans forward with `indexOf`, running in O(|pattern| + |actual|) worst-case time.
 */
export function opportunityMatches(pattern: string, actual: string): boolean {
  const target = actual.toUpperCase();
  const segments = pattern.toUpperCase().split(/\*+/).filter(Boolean);
  if (segments.length === 0) return false;
  let at = 0;
  for (const segment of segments) {
    const found = target.indexOf(segment, at);
    if (found < 0) return false;
    at = found + segment.length;
  }
  return true;
}

/** One opportunity number seen on award rows, with how many award-years carry it. */
export interface NamedOpportunity {
  awardYears: number;
  number: string;
}

/** Values of `opportunity_numbers` that match several numbers, or one number only as a substring or wildcard. */
export interface SharedOpportunity {
  /** Most award-years first, and equals by number. */
  opportunities: NamedOpportunity[];
  values: string[];
}

/**
 * Finds `opportunity_numbers` values that matched more than one distinct opportunity number, or matched a single
 * number only as a substring or `*` wildcard. Exact single matches (ignoring case) are omitted.
 *
 * @param numbers - The opportunity number on each row, one per award-year.
 */
export function sharedOpportunities(
  { opportunity_numbers }: Pick<ProjectFilters, 'opportunity_numbers'>,
  numbers: readonly (string | null)[],
): SharedOpportunity[] {
  if (!opportunity_numbers?.length) return [];

  const byNumber = new Map<string, NamedOpportunity>();
  for (const number of numbers) {
    if (number === null) continue;
    const key = number.toUpperCase();
    const held = byNumber.get(key);
    if (held) held.awardYears += 1;
    else byNumber.set(key, { number, awardYears: 1 });
  }
  const opportunities = [...byNumber.values()].sort(
    (a, b) => b.awardYears - a.awardYears || (a.number < b.number ? -1 : 1),
  );

  const byFound = new Map<string, SharedOpportunity>();
  for (const [folded, value] of new Map(
    opportunity_numbers.map((value) => [value.toUpperCase(), value]),
  )) {
    const found = opportunities.filter(({ number }) => opportunityMatches(value, number));
    if (found.length === 0) continue;
    if (found.length === 1 && found[0]?.number.toUpperCase() === folded) continue;
    const key = found.map(({ number }) => number).join('\n');
    const shared = byFound.get(key) ?? { opportunities: found, values: [] };
    byFound.set(key, shared);
    shared.values.push(value);
  }
  return [...byFound.values()];
}
