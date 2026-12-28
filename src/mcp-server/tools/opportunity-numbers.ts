/**
 * @fileoverview How RePORTER reads funding opportunity numbers: space normalization and splitting,
 * punctuation-only filter validation, linear-time substring and `*` wildcard matching, and values that match
 * several numbers or only part of one.
 * @module mcp-server/tools/opportunity-numbers
 */

import { identifierHyphens } from './optional-input.js';
import type { ProjectFilters } from './project-filters.js';

/** Any letter or digit. A filter value without one matches nearly everything or nothing. */
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/**
 * Boundaries inside a list only. A single substring need not follow any of these forms.
 * Old announcements include HL94-04B and PSAA-084. Prefer a full serial over a year prefix.
 * Only skip a separator between two numbers. A final hyphen is part of the search pattern.
 */
const LIST_NUMBER =
  /(?:(?:(?:RFA-[A-Z0-9*]+|[A-Z]{2,4})-[\d*]{2}|[A-Z]{2,3}\d{2}|[A-Z]{4})-(?:[\d*]{2,3}[A-Z]?|\*)|(?:RFA-[A-Z0-9*]+|PA[RS]?)-\d{2})(?:-\**$|(?=-|$))/iy;
const SAFE_PATTERN = /^[a-z0-9*-]+$/i;

/** Whether a filter entry contains at least one letter or digit. */
export function hasFilterText(value: string): boolean {
  return HAS_LETTER_OR_DIGIT.test(value);
}

interface NormalizedOpportunity {
  kind: 'joined' | 'split' | 'unchanged' | 'invalid';
  omitted?: string[];
  values: string[];
}

/**
 * RePORTER treats spaces as alternatives and can interpret parentheses as a wildcard. Only set aside
 * labels when every remaining part is accounted for. Never salvage a prefix from an ambiguous list.
 */
export function normalizeOpportunityNumber(value: string): NormalizedOpportunity {
  const trimmed = value.trim();
  const invalid: NormalizedOpportunity = { kind: 'invalid', values: [] };
  if (/\b\d{4}-\d{2}-\d{2}\b/.test(trimmed)) return invalid;
  if (SAFE_PATTERN.test(trimmed) && hasFilterText(trimmed)) {
    return { kind: 'unchanged', values: [trimmed] };
  }
  const omitted: string[] = [];
  const bare = trimmed.replace(/\(([^()]*)\)/g, (label, inside: string) => {
    if (label === trimmed) return inside;
    // A year and serial or an old institute prefix can be a filter on its own.
    if (
      /\*|\b[A-Z]{2,4}\d{0,2}[\s—-]+\d{2}|\b(?:RFA|PA[RS]?|[A-Z]{2,3}\d{2})\b|\b\d{2}[\s—-]+\d/i.test(
        label,
      ) ||
      /^\d+[A-Z]?$/i.test(inside.trim())
    )
      return label;
    omitted.push(label);
    return ' ';
  });
  const parts = bare.split(/([,;](?:\s*(?:and|or)(?!\S))?|(?<!\S)(?:and|or)(?!\S))/i);
  const values: string[] = [];
  for (const [index, part] of parts.entries()) {
    if (index % 2) {
      if (/[a-z]/i.test(part)) omitted.push(part.trim());
      continue;
    }
    const segment = part.trim();
    const joined = identifierHyphens(segment).replace(/[\s-]+/g, '-');
    if (!SAFE_PATTERN.test(joined) || !hasFilterText(joined)) return invalid;
    let at = 0;
    while (at < joined.length) {
      LIST_NUMBER.lastIndex = at;
      const number = LIST_NUMBER.exec(joined)?.[0];
      if (!number) {
        if (at || parts.length > 1 || omitted.length || trimmed.startsWith('(')) return invalid;
        values.push(joined);
        break;
      }
      values.push(number);
      at += number.length + 1;
    }
  }
  return {
    kind: values.length > 1 ? 'split' : 'joined',
    values: [...new Set(values)],
    ...(omitted.length && { omitted }),
  };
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
