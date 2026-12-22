/**
 * @fileoverview Reads an investigator's name as a caller types it: into the criterion that finds it, and a
 * test for whether a person on an award is the one meant.
 * @module mcp-server/tools/investigator-name
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';
import type { NameCriterion, UpstreamInvestigator } from '@/services/reporter/types.js';

/** The largest investigator profile id: the source reads ids into 32 bits. */
export const MAX_PROFILE_ID = 2_147_483_647;

/** How well a person fits a typed name: equal on every part given, or only containing them. */
export type NameMatch = 'exact' | 'partial';

export interface InvestigatorName {
  criterion: NameCriterion;
  /** Null when the person's name lacks one of the typed parts. */
  match(person: UpstreamInvestigator): NameMatch | null;
}

/** A name as it is compared: the source ignores case and accents, and writes an initial with or without its period. */
function fold(name: string | null | undefined): string {
  return (name ?? '')
    .normalize('NFD')
    .replace(/\p{M}|\./gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

/** One part of a typed name with single spaces, or empty when it holds no letter. */
function tidy(part: string): string {
  return /\p{L}/u.test(part) ? part.replace(/\s+/g, ' ').trim() : '';
}

/** A name typed in parts. Each part is compared with the same part of the person's name. */
function byParts(criterion: Omit<NameCriterion, 'any_name'>): InvestigatorName {
  const typed = (['last_name', 'first_name', 'middle_name'] as const)
    .map((part) => ({ part, wanted: fold(criterion[part]) }))
    .filter(({ wanted }) => wanted);
  return {
    criterion,
    match(person) {
      if (typed.every(({ part, wanted }) => fold(person[part]) === wanted)) return 'exact';
      return typed.every(({ part, wanted }) => fold(person[part]).includes(wanted))
        ? 'partial'
        : null;
    },
  };
}

/** A name typed without a comma, whose words don't say which part they are. */
function byWords(name: string): InvestigatorName {
  const wanted = fold(name);
  const words = wanted.split(' ');
  return {
    criterion: { any_name: name },
    match(person) {
      const [first, middle, last] = [person.first_name, person.middle_name, person.last_name].map(
        fold,
      );
      const spellings = [
        [first, last],
        [last, first],
        [first, middle, last],
        [last, first, middle],
      ].map((parts) => parts.filter(Boolean).join(' '));
      if (spellings.includes(wanted)) return 'exact';
      const fullName = `${first} ${middle} ${last}`;
      return words.every((word) => fullName.includes(word)) ? 'partial' : null;
    },
  };
}

/**
 * Reads "Last, First Middle", "First Last", or a last name alone.
 *
 * @throws {McpError} `invalid_name` when the input holds no letter. An empty criterion would match every award.
 */
export function parseInvestigatorName(input: string): InvestigatorName {
  // The source looks for the text as sent, so "J." would miss a first name of "JOHN".
  const [beforeComma = '', ...afterComma] = input
    .replace(/(?<!\p{L})(\p{L})\./gu, '$1 ')
    .split(',')
    .map(tidy);
  if (!beforeComma && !afterComma.some(Boolean)) {
    throw validationError(`"${input}" holds no name.`, { reason: 'invalid_name' });
  }
  if (afterComma.length === 0 && beforeComma.includes(' ')) return byWords(beforeComma);

  const given = afterComma.filter(Boolean).join(' ');
  const [, first = given, initial] = /^(.+) (\p{L})$/u.exec(given) ?? [];
  return byParts({
    ...(beforeComma && { last_name: beforeComma }),
    ...(first && { first_name: first }),
    ...(initial && { middle_name: initial }),
  });
}
