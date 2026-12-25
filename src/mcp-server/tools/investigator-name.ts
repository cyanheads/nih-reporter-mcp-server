/**
 * @fileoverview Reads an investigator's name as a paper, a web page, or a CV writes it: into the criteria that
 * find it, and a test for whether a person on an award is the one meant. A name that can be read in two ways is
 * searched in both, in one request.
 * @module mcp-server/tools/investigator-name
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';
import type { NameCriterion, UpstreamInvestigator } from '@/services/reporter/types.js';
import { allOf } from './markdown-text.js';
import {
  hasCapital,
  hasSmallLetter,
  isJoiner,
  isMark,
  isName,
  lettersIn,
  suffixesIn,
  type Word,
  wordsOf,
  wordsToLeaveOut,
} from './name-words.js';

/** The largest investigator profile id: the source reads ids into 32 bits. */
export const MAX_PROFILE_ID = 2_147_483_647;

/** A last name of more words gets no hyphen added, so that a long text can't become a long list. */
const MAX_WORDS_TO_HYPHENATE = 6;

/** Two or three letters that can be initials: together, or apart with periods, hyphens, or spaces. */
const INITIALS = /^(?:[\p{Lu}\p{Ll}]\p{M}*[.\s-]*){2,3}$/u;

/** How well a person fits a typed name: equal on every part given, or only in part. */
export type NameMatch = 'exact' | 'partial';

/** What makes a person fit a name with initials: both on file, only the first there, or the letters in a name. */
export type InitialsFit = 'both' | 'first' | 'name';

/** Letters that were read as the initials of a first and a middle name. */
export interface Initials {
  first: string;
  /** Whether the same letters were read as a name too, which they can't be with periods or spaces in them. */
  isAlsoName: boolean;
  lastName: string;
  middle: string;
  /** Whether NIH is asked for the middle initial too, which misses people without a middle name on file. */
  needsMiddleName: boolean;
  /** As typed. */
  text: string;
}

export interface InvestigatorName {
  /** The name that people are compared with: as typed, without any title or degree that was left out. */
  compared: string;
  /** Every reading of the name. The source finds whoever fits one of them. */
  criteria: NameCriterion[];
  /** Whether the person has the suffix on file that was typed. False when none was. */
  hasSuffix(person: UpstreamInvestigator): boolean;
  initials: Initials | null;
  /** Null when the person fits no reading of the name, or the name has no initials. */
  initialsFit(person: UpstreamInvestigator): InitialsFit | null;
  /** The titles, degrees, and suffixes that NIH isn't asked for, as typed and in that order. */
  leftOut: string[];
  /** Null when the person fits no reading of the name. */
  match(person: UpstreamInvestigator): NameMatch | null;
  /** The name that NIH is asked for: as typed, without anything in `leftOut`. */
  searched: string;
  /** The suffix in `leftOut`, such as `Jr.`, or null when there is none. */
  suffix: string | null;
}

/** What a name says apart from any initials: a last name and the rest, or words in no known order. */
type Reading =
  { given: string; kind: 'parts'; last: string } | { kind: 'words'; words: readonly Word[] };

/** The parts of a person's name, folded for comparison. */
interface PersonName {
  first: string;
  last: string;
  middle: string;
}

/**
 * A name as it is compared: the source ignores case and accents, writes an initial with or without its period,
 * and holds a double last name with a hyphen or with a space.
 */
function fold(name: string | null | undefined): string {
  return (
    (name ?? '')
      // Accents typed apart go before `normalize`, which keeps the cost in line with the length of the name.
      .replace(/\p{M}+/gu, '')
      .normalize('NFD')
      .replace(/\p{M}|\./gu, '')
      .replace(/[\s-]+/g, ' ')
      .trim()
      .toUpperCase()
  );
}

const asTyped = (words: readonly Word[]): string => words.map(({ text }) => text).join(' ');

/** Words as NIH is asked for them. It looks for the text as sent, so "J." would miss a first name of "JOHN". */
function spell(words: readonly Word[]): string {
  return asTyped(words)
    .replace(/(?<!\p{L})(\p{L})\./gu, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parts a given name from the single letter that ends it. */
function givenParts(given: string): Pick<NameCriterion, 'first_name' | 'middle_name'> {
  const [, first = given, middle] = /^(.+) (\p{L})$/u.exec(given) ?? [];
  return { ...(first && { first_name: first }), ...(middle && { middle_name: middle }) };
}

/**
 * A given name as the source can hold it: whole, or with its last or all but its first word as a middle name.
 * An initial in front of a name can have its period on file, as in "A. HEATHER".
 */
function givenReadings(given: string): Pick<NameCriterion, 'first_name' | 'middle_name'>[] {
  const whole = givenParts(given);
  const words = given.split(' ');
  if (whole.middle_name || words.length === 1) return [whole];
  return [
    whole,
    { first_name: given.replace(/(?<!\p{L})\p{L}(?= )/gu, '$&.') },
    ...[words.length - 1, 1].map((at) => ({
      first_name: words.slice(0, at).join(' '),
      middle_name: words.slice(at).join(' '),
    })),
  ];
}

/** A hyphenated name with spaces instead. There is none for any other name. */
function spacedSpelling(name: string): string[] {
  return /\p{L}-+\p{L}/u.test(name) ? [name.replace(/[\s-]+/g, ' ').trim()] : [];
}

/** A last name as typed, with a hyphen in each gap in turn, and with spaces for its hyphens. */
function lastNameSpellings(last: string): string[] {
  const words = last.split(' ');
  const gaps = words.length > MAX_WORDS_TO_HYPHENATE ? [] : words.slice(1).keys();
  const hyphenated = [...gaps].map(
    (gap) => `${words.slice(0, gap + 1).join(' ')}-${words.slice(gap + 1).join(' ')}`,
  );
  return [last, ...hyphenated, ...spacedSpelling(last)];
}

function criteriaOf(reading: Reading): NameCriterion[] {
  if (reading.kind === 'parts') {
    const given = givenReadings(reading.given);
    if (!reading.last) return given;
    return lastNameSpellings(reading.last).flatMap((last_name) =>
      given.map((parts) => ({ last_name, ...parts })),
    );
  }
  const { words } = reading;
  // The source looks for each word by itself, so only a hyphen that is a space on file is in the way.
  const doubleLastNames = [
    { last: words.slice(-1), rest: words.slice(0, -1) },
    { last: words.slice(0, 1), rest: words.slice(1) },
  ].flatMap(({ last, rest }) =>
    spacedSpelling(spell(last)).map((last_name) => ({ last_name, ...givenParts(spell(rest)) })),
  );
  return [{ any_name: spell(words) }, ...doubleLastNames];
}

/** What NIH is asked for a name with initials in it: for them, and for the same letters as a name. */
function criteriaWith(initials: Initials, reading: Reading): NameCriterion[] {
  const { first, isAlsoName, lastName, middle, needsMiddleName, text } = initials;
  const forInitials = lastNameSpellings(lastName).map((last_name) => ({
    last_name,
    first_name: first,
    ...(needsMiddleName && { middle_name: middle }),
  }));
  if (needsMiddleName) return [...criteriaOf(reading), ...forInitials];
  // After a comma, the first initial already finds every first name that holds the letters.
  if (reading.kind === 'parts') return forInitials;
  if (lastName.includes(' ')) return [...forInitials, ...criteriaOf(reading)];
  // As any two words, "Smith JA" would find every James and Jane Smith.
  if (!isAlsoName) return forInitials;
  const plain = text.replaceAll('.', '');
  return [
    ...forInitials,
    { last_name: plain, first_name: lastName },
    { last_name: plain, middle_name: lastName },
  ];
}

/** The words that can be initials: the whole of a given name, or the end or the start of a name without a comma. */
function findInitials(words: readonly Word[], isGivenName: boolean): readonly Word[] {
  const canBeInitials = (run: readonly Word[]) => INITIALS.test(asTyped(run));
  if (isGivenName) return canBeInitials(words) ? words : [];
  /** One word, or all the single letters in a row. */
  const lengthOfRun = (from: readonly Word[]) => {
    const letters = from.findIndex(({ text }) => lettersIn(text) > 1);
    return letters === -1 ? from.length : letters || 1;
  };
  const runs = [words.slice(-lengthOfRun(words.toReversed())), words.slice(0, lengthOfRun(words))];
  return runs.find((run) => run.length < words.length && canBeInitials(run)) ?? [];
}

/**
 * Finds the initials in a name and the last name they belong to.
 *
 * Capitals beside a word in small letters are initials. In a name all in one case a short word is a name as
 * likely as not, and one of three letters with a vowel in it, such as LEE or ANN, nearly always is.
 *
 * @param typed - All that was typed. A degree in small letters tells capitals from a name in capitals too.
 */
function readInitials(
  [beforeComma = [], ...afterComma]: readonly (readonly Word[])[],
  typed: readonly Word[],
): Initials | null {
  const hasComma = afterComma.length > 0;
  const run = findInitials(hasComma ? afterComma.flat() : beforeComma, hasComma);
  const lastName = hasComma ? beforeComma : beforeComma.filter((word) => !run.includes(word));
  if (run.length === 0 || lastName.length === 0) return null;
  // In "Wei X. LI" the short word is the last name.
  if (lastName.some(({ text }) => lettersIn(text) === 1)) return null;

  const text = asTyped(run);
  const isAlsoName = /^\p{L}+\.?$/u.test(text);
  const isBesideSmallLetters =
    !run.some(hasSmallLetter) &&
    typed.some((word) => !run.includes(word) && hasSmallLetter(word) && lettersIn(word.text) > 1);
  if (!isBesideSmallLetters) {
    const isInOneCase = !(typed.some(hasSmallLetter) && typed.some(hasCapital));
    const isLikelyName = isAlsoName && lettersIn(text) === 3 && /[AEIOUY]/.test(fold(text));
    if (!isInOneCase || isLikelyName) return null;
  }
  const [first = '', middle = ''] = text.match(/\p{L}\p{M}*/gu) ?? [];
  return {
    first,
    isAlsoName,
    lastName: spell(lastName),
    middle,
    needsMiddleName: !isBesideSmallLetters,
    text,
  };
}

/** One part of a name on file, without what isn't part of it. Its words are joined as they are compared. */
function bareOf(part: string | null | undefined): { name: string; suffixes: string[] } {
  const parts = (part ?? '').split(',').map(wordsOf);
  const out = wordsToLeaveOut(parts, { isOnFile: true });
  const name = fold(asTyped(parts.flat().filter((word) => !out.has(word))));
  // NIH has a few in one word, such as MEYSKENSJR. No name ends in these two letters.
  return name.length > 2 && name.endsWith('JR')
    ? { name: name.slice(0, -2).trim(), suffixes: ['JR'] }
    : { name, suffixes: suffixesIn(out) };
}

/**
 * Tests people against a reading.
 *
 * @param isWholeWord - Whether a typed word has to be a word on file too, and not letters inside one.
 */
function comparerOf(reading: Reading, isWholeWord: (typed: string) => boolean) {
  const holds = (held: string, { isWhole, wanted }: { isWhole: boolean; wanted: string }) =>
    isWhole ? ` ${held} `.includes(` ${wanted} `) : held.includes(wanted);
  const toTyped = (text = '') => ({ wanted: fold(text), isWhole: isWholeWord(text) });

  if (reading.kind === 'parts') {
    const { first_name, middle_name } = givenParts(reading.given);
    const last = toTyped(reading.last);
    /** A given name of several words, of which the source can hold some as the middle name. */
    const given = !middle_name && reading.given.includes(' ') ? fold(reading.given) : null;
    const givenOf = ({ first, middle }: PersonName) => [first, middle].filter(Boolean).join(' ');
    const typed = [
      { part: 'last' as const, ...last },
      { part: 'first' as const, ...toTyped(first_name) },
      { part: 'middle' as const, ...toTyped(middle_name) },
    ].filter(({ wanted }) => wanted);
    return {
      equals: (name: PersonName) =>
        typed.every(({ part, wanted }) => name[part] === wanted) ||
        (given !== null && name.last === last.wanted && givenOf(name) === given),
      fitsIn: (name: PersonName) =>
        typed.every((word) => holds(name[word.part], word)) ||
        (given !== null && holds(name.last, last) && givenOf(name).includes(given)),
    };
  }

  const whole = fold(spell(reading.words));
  const typed = spell(reading.words)
    .split(' ')
    .map(toTyped)
    .filter(({ wanted }) => wanted);
  return {
    equals: ({ first, last, middle }: PersonName) =>
      [
        [first, last],
        [last, first],
        [first, middle, last],
        [last, first, middle],
      ].some((parts) => parts.filter(Boolean).join(' ') === whole),
    fitsIn: ({ first, last, middle }: PersonName) =>
      typed.every((word) => holds(`${first} ${middle} ${last}`, word)),
  };
}

/**
 * Tests people against initials: the whole last name, and a first and a middle name that start with them. A
 * suffix typed before the initials, as in "Pelham III W.E.", has to be on file too.
 */
function initialsComparerOf(
  initials: Initials,
): (name: PersonName, heldSuffixes: readonly string[]) => 'both' | 'first' | null {
  const words = wordsOf(initials.lastName);
  const suffixes = words.length > 1 ? suffixesIn(words.slice(-1)) : [];
  const last = fold(asTyped(suffixes.length > 0 ? words.slice(0, -1) : words));
  const firstLetter = fold(initials.first);
  const secondLetter = fold(initials.middle);
  return (name, heldSuffixes) => {
    if (!suffixes.every((suffix) => heldSuffixes.includes(suffix))) return null;
    // The second letter can stand for the other half of a first name such as Jin-Hee.
    const [, secondName = ''] = name.first.split(' ');
    if (name.last !== last || !name.first.startsWith(firstLetter)) return null;
    if (name.middle.startsWith(secondLetter) || secondName.startsWith(secondLetter)) return 'both';
    // Having no middle name on file is nothing against the second letter.
    return name.middle ? null : 'first';
  };
}

function matcherOf(
  reading: Reading,
  initials: Initials | null,
  suffixes: readonly string[],
): Pick<InvestigatorName, 'hasSuffix' | 'initialsFit' | 'match'> {
  // Beside small letters capitals are no part of a longer name. In one case they can be, as "JO" is of "JOHN".
  const letters = new Set(
    initials && !initials.needsMiddleName ? spell(wordsOf(initials.text)).split(' ') : [],
  );
  const typed = comparerOf(reading, (text) => letters.has(text));
  const fitInitials = initials ? initialsComparerOf(initials) : () => null;
  const namesOf = (person: UpstreamInvestigator) => {
    const [first, middle, last] = [person.first_name, person.middle_name, person.last_name];
    const onFile = { first: fold(first), middle: fold(middle), last: fold(last) };
    const parts = { first: bareOf(first), middle: bareOf(middle), last: bareOf(last) };
    return {
      onFile,
      bare: { first: parts.first.name, middle: parts.middle.name, last: parts.last.name },
      heldSuffixes: Object.values(parts).flatMap((part) => part.suffixes),
    };
  };
  const fitsTyped = ({ bare, onFile }: ReturnType<typeof namesOf>) =>
    typed.fitsIn(onFile) || typed.fitsIn(bare);

  const match = (person: UpstreamInvestigator): NameMatch | null => {
    const names = namesOf(person);
    const { bare, heldSuffixes, onFile } = names;

    // A suffix that only one of the two has can be all that tells a father from a son.
    const hasSameSuffix =
      suffixes.length === heldSuffixes.length &&
      suffixes.every((suffix) => heldSuffixes.includes(suffix));
    if (typed.equals(bare) && hasSameSuffix) return 'exact';
    if (typed.equals(onFile) && suffixes.length === 0) return 'exact';
    return fitsTyped(names) || fitInitials(bare, heldSuffixes) ? 'partial' : null;
  };
  const initialsFit = (person: UpstreamInvestigator): InitialsFit | null => {
    if (!initials) return null;
    const names = namesOf(person);
    const fit = fitInitials(names.bare, names.heldSuffixes);
    return fit !== 'both' && fitsTyped(names) ? 'name' : fit;
  };
  const hasSuffix = (person: UpstreamInvestigator): boolean => {
    const { heldSuffixes } = namesOf(person);
    return suffixes.length > 0 && suffixes.every((suffix) => heldSuffixes.includes(suffix));
  };
  return { hasSuffix, initialsFit, match };
}

/** Criteria without repeats, which two readings of one name can come to. */
function distinct(criteria: readonly NameCriterion[]): NameCriterion[] {
  const keyOf = ({ any_name, first_name, last_name, middle_name }: NameCriterion) =>
    JSON.stringify([any_name, last_name, first_name, middle_name]);
  return [...new Map(criteria.map((criterion) => [keyOf(criterion), criterion])).values()];
}

/**
 * Reads "Last, First Middle", "First Last", a last name alone, or a last name with initials, each with any
 * titles, degrees, and suffixes around it. A name that is nothing but those is searched as typed.
 *
 * @throws {McpError} `invalid_name` when the input holds no letter. An empty criterion would match every award.
 */
export function parseInvestigatorName(input: string): InvestigatorName {
  const parts = input.split(',').map(wordsOf);
  const typed = parts.flat();
  if (typed.length === 0) {
    throw validationError(`"${input}" holds no name.`, { reason: 'invalid_name' });
  }

  const hasName = typed.some(isName);
  const out = hasName ? wordsToLeaveOut(parts) : new Set<Word>();
  const isSuffix = (word: Word) => suffixesIn([word]).length > 0;
  const partsWithout = (isLeftOut: (word: Word) => boolean) =>
    parts.map((words) => words.filter((word) => !isLeftOut(word)));
  const listed = (kept: readonly (readonly Word[])[]) =>
    out.size === 0
      ? input
      : kept
          .filter((words) => words.length > 0)
          .map(asTyped)
          .join(', ');

  let kept = partsWithout((word) => out.has(word) || (hasName && isMark(word)));
  const isGivenNameLeft = kept.slice(1).some((words) => words.length > 0);
  if (!isGivenNameLeft && parts.slice(1).some((words) => words.length > 0)) {
    // What followed the comma is gone, so "Jennifer Doudna, PhD" is a first and a last name.
    kept = kept.slice(0, 1);
  }

  const [beforeComma = [], ...afterComma] = kept;
  const last = spell(beforeComma);
  const reading: Reading =
    afterComma.length === 0 && last.includes(' ')
      ? { kind: 'words', words: beforeComma }
      : { kind: 'parts', last, given: spell(afterComma.flat()) };
  const initials = hasName ? readInitials(kept, typed) : null;
  return {
    compared: listed(partsWithout((word) => out.has(word) && !isSuffix(word))),
    criteria: distinct(initials ? criteriaWith(initials, reading) : criteriaOf(reading)),
    initials,
    leftOut: typed.filter((word) => out.has(word) && !isJoiner(word)).map(({ text }) => text),
    searched: listed(kept),
    suffix: asTyped(typed.filter((word) => out.has(word) && isSuffix(word))) || null,
    ...matcherOf(reading, initials, suffixesIn(out)),
  };
}

/**
 * Says how a name was read, for a caller who meant it another way: what was left out, and any initials. There
 * is nothing to say about a name that was read as it stands.
 *
 * @param isCompared - Whether people are compared with the name. Otherwise all that RePORTER finds is returned.
 */
export function nameNotes(
  { initials, leftOut, searched }: InvestigatorName,
  { isCompared }: { isCompared: boolean },
): string[] {
  const notes: string[] = [];
  if (leftOut.length > 0) {
    const words = allOf.format(leftOut.map((word) => `"${word}"`));
    notes.push(
      `${words} ${leftOut.length === 1 ? 'was' : 'were'} left out, so the name searched was "${searched}".`,
    );
  }
  if (!initials) return notes;

  const { isAlsoName, lastName, needsMiddleName, text } = initials;
  const first = initials.first.toUpperCase();
  const middle = initials.middle.toUpperCase();
  notes.push(`"${text}" was read as ${isAlsoName ? 'a name and as initials' : 'initials'}.`);
  if (isCompared) {
    notes.push(
      `The initials fit people with the last name "${lastName}", a first name that starts with ${first}, and a middle name that starts with ${middle}${needsMiddleName ? '' : ' or is not on file'}.`,
    );
  } else if (needsMiddleName) {
    notes.push(
      `For the initials RePORTER was asked for the last name "${lastName}", a first name with ${first} in it, and a middle name with ${middle} in it.`,
    );
  } else {
    notes.push(
      `For the initials RePORTER was asked for the last name "${lastName}" and a first name with ${first} in it, but not for the ${middle}, which nihreporter_get_pi_portfolio checks.`,
    );
  }
  if (needsMiddleName) {
    notes.push(
      isAlsoName
        ? 'People with no middle name on file can be missed. Mixed case settles it: "Doudna JA" is initials, and "Li, Bo" is a name.'
        : 'People with no middle name on file can be missed, unless the name is in mixed case, as in "Doudna JA".',
    );
  } else if (isAlsoName) {
    notes.push(
      `If it is only a name, write it as "${text.slice(0, 1)}${text.slice(1).toLowerCase()}".`,
    );
  }
  return notes;
}
