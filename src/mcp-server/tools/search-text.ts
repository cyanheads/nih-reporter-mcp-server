/**
 * @fileoverview Reads search text and writes it so that RePORTER takes it the way it was meant. Sent as typed,
 * much of it changes meaning in silence: an open quote drops the filter, `COVID-19` finds either half, two
 * phrases side by side find either one, AND doesn't go before OR, and `Parkinson's` misses every award that
 * writes it with a curly apostrophe.
 * @module mcp-server/tools/search-text
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';

export type TextOperator = 'advanced' | 'and' | 'or';

/** Parentheses inside one another that an expression may have. Each level takes room on the call stack. */
const MAX_NESTING = 100;

/** A part of an expression as it is sent. A compound one needs parentheses inside another. */
interface Expression {
  isCompound: boolean;
  text: string;
}

type Token =
  | { kind: 'close' | 'open' }
  /** `typed` tells an operator in capitals from the same word in a sentence. */
  | { kind: 'operator'; typed: string; word: string }
  /** `typed` is a phrase with its quotes, or a word. */
  | { kind: 'term'; sent: Expression; typed: string };

/** A word or phrase that names something in the possessive, where the text lacks the plain name. */
export interface PossessiveTerm {
  /** `typed` without each `'s`. */
  plain: string;
  /** As it can be written in `text`: a phrase with its quotes, or a word. */
  typed: string;
  /** The possessives in it, such as `Parkinson's` in `"Parkinson's disease"`. */
  words: string[];
}

const HAS_WORD = /[\p{L}\p{N}]/u;

/** Punctuation inside a word. The source splits the word there and looks for either half, unless it is quoted. */
const INNER_PUNCTUATION = /[\p{L}\p{M}\p{N}][^\p{L}\p{M}\p{N}]+[\p{L}\p{N}]/u;

/** A phrase, a parenthesis, or a word. Commas and semicolons part words, except inside a number such as `2,4`. */
const TOKEN = /"(?<phrase>[^"]*)"|[()]|(?:[^\s()",;]|(?<=\d)[,;](?=\d))+/g;

/** What people type for the apostrophe inside a word. The source splits the word at any but `'` and `’`. */
const TYPED_APOSTROPHE = /(?<=[\p{L}\p{M}])[‘’‛ʼ＇′`´](?=\p{L})/gu;

/** One inside a word. Beside a digit it is a prime, as in `5'-UTR`, and the source reads every spelling alike. */
const INNER_APOSTROPHE = /(?<=[\p{L}\p{M}])'(?=\p{L})/gu;

/** A word as the source splits them: at everything but an apostrophe inside it. */
const WORD = /[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}\p{N}]+)*/gu;

/** The ending of a possessive, at the end of a {@link WORD}. */
const POSSESSIVE_ENDING = /(?<=[\p{L}\p{M}])'s(?!'?[\p{L}\p{M}\p{N}])/giu;

function refused(problem: string) {
  return validationError(`text can't be searched: ${problem}.`, { reason: 'invalid_text' });
}

/**
 * A word or phrase as it is sent. The source takes `Parkinson's` and `Parkinson’s` for different words and holds
 * both, so one with an apostrophe goes out once all straight and once all curly. Awards that mix the two inside
 * one phrase are too few for a spelling of their own.
 */
function spellTerm(typed: string): Expression {
  const straight = !typed.startsWith('"') && INNER_PUNCTUATION.test(typed) ? `"${typed}"` : typed;
  const curly = straight.replace(INNER_APOSTROPHE, '’');
  return curly === straight
    ? { isCompound: false, text: straight }
    : { isCompound: true, text: `${straight} OR ${curly}` };
}

/** Leaves out what holds no letter or digit, which stands for nothing to look for. */
function tokenize(text: string): Token[] {
  if ((text.split('"').length - 1) % 2 === 1)
    throw refused('it has a double quote without a partner');
  // The source fails on a backslash. Mostly it escapes a quote that needed no escaping.
  const plain = text.replaceAll('\\', ' ').replace(TYPED_APOSTROPHE, "'");
  return [...plain.matchAll(TOKEN)].flatMap(([match, phrase]): Token[] => {
    if (match === '(') return [{ kind: 'open' }];
    if (match === ')') return [{ kind: 'close' }];
    if (!HAS_WORD.test(match)) return [];
    if (phrase === undefined && /^(?:and|or|not)$/i.test(match)) {
      return [{ kind: 'operator', typed: match, word: match.toUpperCase() }];
    }
    const typed = phrase === undefined ? match : `"${phrase.replace(/\s+/g, ' ').trim()}"`;
    return [{ kind: 'term', sent: spellTerm(typed), typed }];
  });
}

/** Encloses what would otherwise fall apart inside a larger expression. */
function enclosed({ isCompound, text }: Expression): string {
  return isCompound ? `(${text})` : text;
}

/** Joins the terms alone. The source ignores joining words here, so parentheses mean nothing either. */
function joinTerms(tokens: readonly Token[], operator: 'and' | 'or'): string {
  const joint = operator.toUpperCase();
  const terms: string[] = [];
  for (const token of tokens) {
    if (token.kind === 'term') {
      terms.push(operator === 'and' ? enclosed(token.sent) : token.sent.text);
    }
    // In capitals it was meant as an operator, and leaving out a NOT would find what it rules out.
    if (token.kind === 'operator' && token.typed === token.word && token.word !== joint) {
      throw refused(
        `${token.word} in it works only with text_operator "advanced". Set that, or leave ${token.word} out`,
      );
    }
  }
  if (terms.length === 0) throw refused('it holds no word to look for');
  return terms.join(terms.some((term) => term.includes('"')) ? ` ${joint} ` : ' ');
}

/** Rewrites an expression with AND between neighbors and with parentheses for AND before OR. */
function spellOut(tokens: readonly Token[]): string {
  let at = 0;
  let depth = 0;
  const take = (word: string): boolean => {
    const token = tokens[at];
    const isNext = token?.kind === 'operator' && token.word === word;
    if (isNext) at++;
    return isNext;
  };

  function readTerm(): Expression {
    const before = tokens[at - 1];
    const token = tokens[at++];
    if (token?.kind === 'term') return token.sent;
    if (token?.kind === 'open') {
      if (++depth > MAX_NESTING) {
        throw refused(`its parentheses are nested more than ${MAX_NESTING} deep`);
      }
      const group = readAlternatives();
      depth--;
      if (tokens[at++]?.kind !== 'close') throw refused('a parenthesis in it is never closed');
      return group;
    }
    if (token?.kind === 'operator') {
      if (before?.kind === 'operator') {
        throw refused(`${before.word} and ${token.word} stand side by side in it`);
      }
      throw refused(
        token.word === 'NOT'
          ? 'NOT in it has to follow a word or phrase, as in cancer NOT breast'
          : `${token.word} in it has nothing before it`,
      );
    }
    if (before?.kind === 'operator') throw refused(`${before.word} in it has nothing after it`);
    if (!token) {
      throw refused(
        before ? 'a parenthesis in it is never closed' : 'it holds no word to look for',
      );
    }
    throw refused(
      before ? 'a pair of parentheses in it is empty' : 'a parenthesis in it was never opened',
    );
  }

  function readNeighbors(): Expression {
    const parts = [enclosed(readTerm())];
    for (;;) {
      const hasAnd = take('AND');
      const isExcluded = take('NOT');
      const next = tokens[at]?.kind;
      if (!hasAnd && !isExcluded && next !== 'term' && next !== 'open') break;
      parts.push(`${isExcluded ? 'NOT ' : ''}${enclosed(readTerm())}`);
    }
    return { isCompound: parts.length > 1, text: parts.join(' AND ') };
  }

  function readAlternatives(): Expression {
    const first = readNeighbors();
    if (!take('OR')) return first;
    const parts = [enclosed(first)];
    do parts.push(enclosed(readNeighbors()));
    while (take('OR'));
    return { isCompound: true, text: parts.join(' OR ') };
  }

  const { text } = readAlternatives();
  if (at < tokens.length) throw refused('a parenthesis in it was never opened');
  return text;
}

/**
 * Writes `text` for the source. A word with punctuation inside it becomes a phrase, one with an apostrophe goes
 * out in both spellings, and in an expression a space is an AND.
 *
 * @throws {McpError} `invalid_text` when no one reading is left.
 */
export function toSearchText(text: string, operator: TextOperator): string {
  const tokens = tokenize(text);
  return operator === 'advanced' ? spellOut(tokens) : joinTerms(tokens, operator);
}

/**
 * Finds the possessives whose plain name `text` doesn't hold. The source takes `Parkinson's` and `Parkinson` for
 * different words. Sending both unasked would widen the search, since `Down's` would find every "down".
 *
 * @param text - Already through {@link toSearchText}.
 */
export function possessivesIn(text: string): PossessiveTerm[] {
  const typedTerms = tokenize(text).flatMap((token) => (token.kind === 'term' ? token.typed : []));
  const wordsOf = (typed: string): string[] => typed.match(WORD) ?? [];
  const held = new Set(typedTerms.flatMap(wordsOf).map((word) => word.toUpperCase()));
  const found = new Map<string, PossessiveTerm>();
  for (const term of typedTerms) {
    const words = wordsOf(term).filter((word) => {
      const plain = word.replace(POSSESSIVE_ENDING, '');
      return plain !== word && !held.has(plain.toUpperCase());
    });
    if (words.length === 0) continue;
    // A word keeps the punctuation inside it and loses what stands around it.
    const typed = term.startsWith('"')
      ? term
      : (/[\p{L}\p{N}].*[\p{L}\p{M}\p{N}]/u.exec(term)?.[0] ?? term);
    const key = typed.toUpperCase();
    if (found.has(key)) continue;
    const plain = typed.replace(POSSESSIVE_ENDING, '');
    found.set(key, { typed, plain, words: [...new Set(words)] });
  }
  return [...found.values()];
}
