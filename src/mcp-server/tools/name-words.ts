/**
 * @fileoverview The words of a person's name, and which of them aren't part of it: the titles, degrees, and
 * suffixes that a paper or a CV puts around a name, and that NIH has on file now and then.
 * @module mcp-server/tools/name-words
 */

/** Left out at the start of a name or of its given part. */
const TITLES: ReadonlySet<string> = new Set(['DR', 'PROF', 'PROFESSOR', 'MR', 'MRS', 'MS']);

/** Left out at the end, or between commas. */
const DEGREES: ReadonlySet<string> = new Set([
  ...['PHD', 'MD', 'DO', 'DVM', 'VMD', 'DDS', 'DMD', 'DSC', 'SCD', 'DRPH', 'DPHIL', 'PHARMD'],
  ...['PSYD', 'EDD', 'DNP', 'JD', 'MPH', 'MHS', 'MBA', 'MBBS', 'MBCHB', 'MSC', 'MS', 'MA', 'RN'],
]);

/** Left out where a degree is, but compared with the name on file. Two spellings of one suffix are equal. */
const SUFFIXES: ReadonlyMap<string, string> = new Map([
  ['JR', 'JR'],
  ['SR', 'SR'],
  ['II', 'II'],
  ['2ND', 'II'],
  ['III', 'III'],
  ['3RD', 'III'],
  ['IV', 'IV'],
  ['4TH', 'IV'],
]);

/** Of all these, what is two initials after a single name: "Smith MD" is M. D. Smith. */
const ALSO_INITIALS: ReadonlySet<string> = new Set([
  ...['DR', 'MR'],
  ...['MD', 'MA', 'MS', 'DO', 'JD', 'RN'],
  ...['JR', 'SR', 'IV'],
]);

/** Of those, what is never initials with a small second letter, as in "Smith Jr". */
const PLAIN_IN_SMALL_LETTERS: ReadonlySet<string> = new Set(['DR', 'MR', 'MS', 'JR', 'SR']);

/** Degrees that are also names. That is what they are in small letters, and in a name that is all capitals. */
const ALSO_NAMES: ReadonlySet<string> = new Set(['MA', 'DO']);

/**
 * Degrees and a suffix that are also last names. Small letters say so after a single name, with or without a
 * middle initial, as in "Chika Mba".
 */
const ALSO_LAST_NAMES: ReadonlySet<string> = new Set(['MBA', 'EDD', 'II']);

/** One word as typed, or a degree written in several, such as "Ph. D.". */
export interface Word {
  /** Without periods, spaces, and parentheses, in capitals. */
  code: string;
  text: string;
}

export const lettersIn = (text: string): number => text.match(/\p{L}/gu)?.length ?? 0;
export const hasCapital = ({ text }: Word): boolean => /\p{Lu}/u.test(text);
export const hasSmallLetter = ({ text }: Word): boolean => /\p{Ll}/u.test(text);

/** Neither a letter nor a digit, as in a stray dash. It stands for nothing in a name. */
export const isMark = ({ text }: Word): boolean => !/[\p{L}\p{N}]/u.test(text);

/** What stands between two degrees, as in "MD / PhD". */
export const isJoiner = ({ text }: Word): boolean => /^[/&+-]+$/.test(text);

/** A title has no period inside: `M.S.` is a degree or initials. */
const isTitle = ({ code, text }: Word): boolean => TITLES.has(code) && /^\p{L}+\.?$/u.test(text);

function toWord(text: string): Word {
  return { text, code: text.replace(/[.()\s]/g, '').toUpperCase() };
}

/** The degrees and suffixes a word stands for, two in "MD/PhD", or none when it is something else. */
function credentialsIn({ code }: Word): string[] {
  const codes = code.split(/[/&+-]/).filter(Boolean);
  const isCredential =
    codes.every((one) => DEGREES.has(one) || SUFFIXES.has(one)) &&
    // A double name, such as Do-Ma.
    (codes.length === 1 || !codes.every((one) => ALSO_NAMES.has(one)));
  return isCredential ? codes : [];
}

const isCredential = (word: Word): boolean => credentialsIn(word).length > 0;

/** The suffixes among `words`, each in the one spelling it is compared in. */
export function suffixesIn(words: Iterable<Word>): string[] {
  return [...words].flatMap(credentialsIn).flatMap((code) => SUFFIXES.get(code) ?? []);
}

/** Whether a word can be the name itself, and not only stand beside one. */
export function isName(word: Word): boolean {
  return (
    lettersIn(word.text) > 1 &&
    (ALSO_NAMES.has(word.code) || !(isTitle(word) || isCredential(word)))
  );
}

/** How many of `texts`, from `at` on, spell one degree with spaces in it. None is 0. */
function spacedDegreeAt(texts: readonly string[], at: number): number {
  const isLetter = (text = '') => /^\p{L}\.?$/u.test(text);
  const isDegree = (length: number) => {
    const run = texts.slice(at, at + length);
    const { code } = toWord(run.join(''));
    if (run.length < length || !DEGREES.has(code)) return false;
    // Without its periods "Ed D" is a first name and an initial.
    if (code !== 'PHD' && !run.every((text) => text.endsWith('.'))) return false;
    // In "J. M. A." the last two are initials like the first.
    return !(run.every(isLetter) && (isLetter(texts[at - 1]) || isLetter(texts[at + length])));
  };
  return [4, 3, 2].find(isDegree) ?? 0;
}

/** Parts "Dr.Jennifer" in two, but not "Dr.PH", which is a degree. */
function splitTitle(text: string): string[] {
  const [, title = '', name = ''] = /^(\p{L}+)\.(\p{L}{2}.*)$/u.exec(text) ?? [];
  const isGlued = TITLES.has(title.toUpperCase()) && !DEGREES.has(toWord(text).code);
  return isGlued ? [`${title}.`, name] : [text];
}

/** The words between two commas. There are none in a part without a letter. */
export function wordsOf(part: string): Word[] {
  if (!/\p{L}/u.test(part)) return [];
  const texts = part.split(/\s+/).filter(Boolean).flatMap(splitTitle);
  const words: Word[] = [];
  for (let at = 0; at < texts.length; ) {
    const length = spacedDegreeAt(texts, at) || 1;
    words.push(toWord(texts.slice(at, at + length).join(' ')));
    at += length;
  }
  return words;
}

/**
 * Finds the titles, degrees, and suffixes in a name, given as its words between commas. They stand at the
 * start or the end of a part, or make up a whole part after a comma. The last name on its own is never one.
 *
 * @param isOnFile - For a part of a name as NIH has it, where nothing after a name is initials.
 */
export function wordsToLeaveOut(
  parts: readonly (readonly Word[])[],
  { isOnFile = false } = {},
): ReadonlySet<Word> {
  const out = new Set<Word>();
  const hasNameInSmallLetters = parts.flat().some((word) => isName(word) && hasSmallLetter(word));
  let left = parts.flat().filter(({ text }) => lettersIn(text) > 0).length;
  /** Of those, the ones that aren't a single letter. */
  let longLeft = parts.flat().filter(({ text }) => lettersIn(text) > 1).length;
  const leaveOut = (word: Word) => {
    out.add(word);
    if (!isJoiner(word)) left -= 1;
    if (lettersIn(word.text) > 1) longLeft -= 1;
  };

  for (const part of parts) {
    for (const word of part.slice(0, -1)) {
      if (!isTitle(word)) break;
      leaveOut(word);
    }
  }
  const hasTitle = out.size > 0;

  /** After a single name. A title before it, or another degree in the same run, says it is a degree. */
  const isInitials = ({ code, text }: Word, isInRun: boolean) =>
    ALSO_INITIALS.has(code) &&
    left === 2 &&
    !(isInRun || hasTitle || isOnFile) &&
    !(PLAIN_IN_SMALL_LETTERS.has(code) && /^\p{Lu}\p{Ll}/u.test(text));

  const isNameHere = (word: Word) =>
    (ALSO_NAMES.has(word.code) && (hasSmallLetter(word) || !hasNameInSmallLetters)) ||
    (ALSO_LAST_NAMES.has(word.code) && hasSmallLetter(word) && longLeft <= 2 && !isOnFile);

  /** Whether the part after the one being read is out as a whole, which puts this one in the same run. */
  let isRunAhead = false;
  for (const [index, part] of [...parts.entries()].toReversed()) {
    if (part.length === 0) continue;
    const isAllOutside =
      index > 0 && part.every((word) => isTitle(word) || isCredential(word) || isJoiner(word));
    let isInRun = isAllOutside && isRunAhead;
    let leftInPart = part.filter((word) => !out.has(word)).length;
    for (const word of part.toReversed()) {
      if (out.has(word)) continue;
      const canGo = isAllOutside
        ? !isInitials(word, isInRun)
        : leftInPart > 1 &&
          ((isInRun && isJoiner(word)) ||
            (isCredential(word) && !isNameHere(word) && !isInitials(word, isInRun)));
      if (!canGo) break;
      leaveOut(word);
      leftInPart -= 1;
      isInRun = true;
    }
    isRunAhead = leftInPart === 0;
  }
  return out;
}
