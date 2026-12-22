/**
 * @fileoverview Reads search text and writes it so that RePORTER takes it the way it was meant. Sent as typed,
 * much of it changes meaning in silence: an open quote drops the filter, `COVID-19` finds either half, two
 * phrases side by side find either one, and AND doesn't go before OR.
 * @module mcp-server/tools/search-text
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';

export type TextOperator = 'advanced' | 'and' | 'or';

type Token =
  | { kind: 'close' | 'open' }
  /** `typed` tells an operator in capitals from the same word in a sentence. */
  | { kind: 'operator'; typed: string; word: string }
  /** `text` as it is sent, a phrase with its quotes. */
  | { kind: 'term'; text: string };

/** A part of an expression as it is sent. A compound one needs parentheses inside another. */
interface Expression {
  isCompound: boolean;
  text: string;
}

const HAS_WORD = /[\p{L}\p{N}]/u;

/** Punctuation inside a word. The source splits the word there and looks for either half, unless it is quoted. */
const INNER_PUNCTUATION = /[\p{L}\p{M}\p{N}][^\p{L}\p{M}\p{N}]+[\p{L}\p{N}]/u;

/** A phrase, a parenthesis, or a word. Commas and semicolons part words, except inside a number such as `2,4`. */
const TOKEN = /"(?<phrase>[^"]*)"|[()]|(?:[^\s()",;]|(?<=\d)[,;](?=\d))+/g;

function refused(problem: string) {
  return validationError(`text can't be searched: ${problem}.`, { reason: 'invalid_text' });
}

/** Leaves out what holds no letter or digit, which stands for nothing to look for. */
function tokenize(text: string): Token[] {
  if ((text.split('"').length - 1) % 2 === 1)
    throw refused('it has a double quote without a partner');
  // The source fails on a backslash. Mostly it escapes a quote that needed no escaping.
  return [...text.replaceAll('\\', ' ').matchAll(TOKEN)].flatMap(([match, phrase]): Token[] => {
    if (match === '(') return [{ kind: 'open' }];
    if (match === ')') return [{ kind: 'close' }];
    if (!HAS_WORD.test(match)) return [];
    if (phrase !== undefined) {
      return [{ kind: 'term', text: `"${phrase.replace(/\s+/g, ' ').trim()}"` }];
    }
    if (/^(?:and|or|not)$/i.test(match)) {
      return [{ kind: 'operator', typed: match, word: match.toUpperCase() }];
    }
    return [{ kind: 'term', text: INNER_PUNCTUATION.test(match) ? `"${match}"` : match }];
  });
}

/** Joins the terms alone. The source ignores joining words here, so parentheses mean nothing either. */
function joinTerms(tokens: readonly Token[], operator: 'and' | 'or'): string {
  const joint = operator.toUpperCase();
  const terms: string[] = [];
  for (const token of tokens) {
    if (token.kind === 'term') terms.push(token.text);
    // In capitals it was meant as an operator, and leaving out a NOT would find what it rules out.
    if (token.kind === 'operator' && token.typed === token.word && token.word !== joint) {
      throw refused(
        `${token.word} in it works only with text_operator "advanced". Set that, or leave ${token.word} out`,
      );
    }
  }
  if (terms.length === 0) throw refused('it holds no word to look for');
  return terms.join(terms.some((term) => term.startsWith('"')) ? ` ${joint} ` : ' ');
}

/** Rewrites an expression with AND between neighbors and with parentheses for AND before OR. */
function spellOut(tokens: readonly Token[]): string {
  let at = 0;
  const take = (word: string): boolean => {
    const token = tokens[at];
    const isNext = token?.kind === 'operator' && token.word === word;
    if (isNext) at++;
    return isNext;
  };
  const enclosed = ({ isCompound, text }: Expression) => (isCompound ? `(${text})` : text);

  function readTerm(): Expression {
    const before = tokens[at - 1];
    const token = tokens[at++];
    if (token?.kind === 'term') return { isCompound: false, text: token.text };
    if (token?.kind === 'open') {
      const group = readAlternatives();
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
 * Writes `text` for the source. A word with punctuation inside it becomes a phrase, and in an expression a space
 * is an AND.
 *
 * @throws {McpError} `invalid_text` when no one reading is left.
 */
export function toSearchText(text: string, operator: TextOperator): string {
  const tokens = tokenize(text);
  return operator === 'advanced' ? spellOut(tokens) : joinTerms(tokens, operator);
}
