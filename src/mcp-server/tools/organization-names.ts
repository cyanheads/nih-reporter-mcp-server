/**
 * @fileoverview How RePORTER matches the name of an organization: the spellings a whole name is sent in, which
 * names on file a value finds, and the values that find more than one.
 * @module mcp-server/tools/organization-names
 */

import type { ProjectFilters } from './project-filters.js';

/** Longer than any name on file. The longest of 2,436 has 87 characters. */
const MAX_NAME_LENGTH = 120;

/**
 * Strips combining diacritics via NFD in linear time: dropping any combining marks already present prevents
 * `.normalize('NFD')` from sorting a long run of marks on one base character.
 */
export function stripAccents(text: string): string {
  return text
    .replace(/\p{M}+/gu, '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '');
}

/** A name as the server compares it: in capitals, accents stripped, each run of spaces as one. */
function fold(name: string): string {
  return stripAccents(name).replace(/\s+/g, ' ').trim().toUpperCase();
}

/**
 * Sends each organization name both as typed and with NFD accents stripped (deduplicated). RePORTER's
 * `org_names` (`contains`) does not fold accents and award rows store ASCII spellings, so an accented query
 * alone misses every award.
 */
export function expandOrgNames(values: readonly string[]): string[] {
  return [...new Set(values.flatMap((value) => [value, stripAccents(value)]))];
}

/**
 * The spellings a whole name is sent in: as typed, with single spaces, with each space doubled in turn, and with
 * one at the end. The source compares spaces too, and about one name in a hundred is on file with an extra one,
 * which rows show nowhere. A text too long for a name goes out as typed alone.
 */
export function exactSpellings(name: string): string[] {
  if (name.length > MAX_NAME_LENGTH) return [name];
  const plain = name.replace(/\s+/g, ' ');
  const doubled = [...plain.matchAll(/ /g)].map(
    ({ index }) => `${plain.slice(0, index)} ${plain.slice(index)}`,
  );
  return [...new Set([name, plain, ...doubled, `${plain} `])];
}

/**
 * Tells which names on file `value` finds. For `contains`, each of its words starts a word of the name, in any
 * order. The source splits words at spaces only, so `&` is one, and so is `A&M`.
 */
export function nameFinder(
  value: string,
  match: ProjectFilters['org_match'],
): (name: string) => boolean {
  const wanted = fold(value);
  if (match === 'exact') return (name) => fold(name) === wanted;
  const words = [...new Set(wanted.split(' '))];
  return (name) => {
    const held = fold(name).split(' ');
    return words.every((word) => held.some((start) => start.startsWith(word)));
  };
}

/** One organization by name, whatever ids it has. */
export interface NamedOrganization {
  awardYears: number;
  name: string;
}

/** Values of `org_names` that find the same organizations, and more than one of them. */
export interface SharedName {
  /** Those of `values` that are the whole name of one of the organizations. */
  exact: string[];
  /** Whoever has the most award-years first, and equals by name. */
  organizations: NamedOrganization[];
  values: string[];
}

/**
 * Finds the values that several organizations answer to. None with `org_match` "exact", which finds one.
 *
 * @param names - The name on each row, one for each award-year.
 */
export function sharedNames(
  { org_match, org_names }: Pick<ProjectFilters, 'org_match' | 'org_names'>,
  names: readonly (string | null)[],
): SharedName[] {
  if (org_match === 'exact' || !org_names?.length) return [];

  const byName = new Map<string, NamedOrganization>();
  for (const name of names) {
    if (name === null) continue;
    const held = byName.get(fold(name));
    if (held) held.awardYears += 1;
    else byName.set(fold(name), { name, awardYears: 1 });
  }
  const organizations = [...byName.values()].sort(
    (a, b) => b.awardYears - a.awardYears || (a.name < b.name ? -1 : 1),
  );

  const byFound = new Map<string, SharedName>();
  // Two spellings of one value are one.
  for (const [folded, value] of new Map(org_names.map((value) => [fold(value), value]))) {
    const isFound = nameFinder(value, org_match);
    const found = organizations.filter(({ name }) => isFound(name));
    if (found.length < 2) continue;
    const key = found.map(({ name }) => name).join('\n');
    const shared = byFound.get(key) ?? { exact: [], organizations: found, values: [] };
    byFound.set(key, shared);
    shared.values.push(value);
    if (byName.has(folded)) shared.exact.push(value);
  }
  return [...byFound.values()];
}
