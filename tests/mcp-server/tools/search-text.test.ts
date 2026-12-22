/**
 * @fileoverview What NIH is sent for the text a caller types. The source drops a filter it can't read, or reads it
 * as something wider, and says so in neither case, so what arrives there is the thing to check.
 * @module tests/mcp-server/tools/search-text.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { rejectionOf, settle, useFakeClock } from '../../helpers/fake-clock.js';
import { useFakeNih } from '../../helpers/fake-nih.js';
import { type FilterInput, searchWith } from '../../helpers/filters.js';

useFakeClock();
const nih = useFakeNih();

type Operator = NonNullable<FilterInput['text_operator']>;

let asked = 0;

/** The search text NIH receives for `text`. */
async function sentFor(text: string, text_operator: Operator = 'and'): Promise<unknown> {
  nih.projects([]);
  // Another amount each time, or an answer from the cache would leave the last request someone else's.
  await settle(searchWith({ text, text_operator, award_amount_min: ++asked }));
  const search = nih.requests.at(-1)?.body.criteria.advanced_text_search;
  return (search as { search_text: string }).search_text;
}

const refusal = (text: string, text_operator: Operator) =>
  settle(rejectionOf(searchWith({ text, text_operator })));

describe('text for all of the words', () => {
  it.each([
    ['plain words, as they are', 'gene editing', 'gene editing'],
    ['repeated spaces', '  gene \n editing ', 'gene editing'],
    ['a phrase alone', '"gene editing"', '"gene editing"'],
    // Side by side, the source reads two phrases as either one.
    ['two phrases', '"gene editing" "retina"', '"gene editing" AND "retina"'],
    [
      'a phrase between words',
      'CRISPR "gene editing" retina',
      'CRISPR AND "gene editing" AND retina',
    ],
    ['a phrase stuck to a word', 'CRISPR"gene editing"', 'CRISPR AND "gene editing"'],
    // The source splits these and takes either half.
    ['a hyphenated word', 'COVID-19', '"COVID-19"'],
    ['two hyphenated words', 'COVID-19 SARS-CoV-2', '"COVID-19" AND "SARS-CoV-2"'],
    ['a slash inside a word', 'HIV/AIDS stigma', '"HIV/AIDS" AND stigma'],
    ['letters beyond ASCII', 'NF-κB', '"NF-κB"'],
    ['an accented word', 'Sjögren', 'Sjögren'],
    ['a decomposed accent', 'Sjo\u0308gren', 'Sjo\u0308gren'],
    ['a prime and a hyphen', "5'-UTR", `"5'-UTR"`],
    ['punctuation at the end of a word', 'CD4+ cells?', 'CD4+ cells?'],
    ['commas between words', 'diabetes,obesity; stroke', 'diabetes obesity stroke'],
    ['a comma inside a number', '2,4-D', '"2,4-D"'],
    ['signs that stand alone', 'base & editing - retina', 'base editing retina'],
    ['parentheses', 'gene editing (CRISPR)', 'gene editing CRISPR'],
    ['a parenthesis left open', '(gene editing', 'gene editing'],
    ['a parenthesis in a phrase', '"poly (A"', '"poly (A"'],
    ['a backslash', 'gene\\editing\\', 'gene editing'],
    ['escaped quotes', '\\"gene editing\\"', '"gene editing"'],
    ['curly quotes', '“gene editing”', '"gene editing"'],
    ['a curly apostrophe', 'Alzheimer’s', `"Alzheimer's"`],
    ['a long hyphen', 'COVID–19', '"COVID-19"'],
    ['an empty phrase beside a word', 'retina ""', 'retina'],
    [
      'joining words in a sentence',
      '"gene editing" and "retina" or not',
      '"gene editing" AND "retina"',
    ],
    ['AND between words', 'gene AND editing', 'gene editing'],
  ])('sends %s so that each is needed', async (_, text, sent) => {
    expect(await sentFor(text)).toBe(sent);
  });
});

describe('text for any of the words', () => {
  it.each([
    ['gene editing', 'gene editing'],
    ['COVID-19 "gene editing" retina', '"COVID-19" OR "gene editing" OR retina'],
    ['gene OR editing', 'gene editing'],
  ])('sends %j as %j', async (text, sent) => {
    expect(await sentFor(text, 'or')).toBe(sent);
  });
});

describe('text with operators', () => {
  it.each([
    ['marsh AND NOT tidal', 'marsh AND NOT tidal'],
    ['marsh not tidal', 'marsh AND NOT tidal'],
    // The source reads a space as OR.
    ['gene editing', 'gene AND editing'],
    ['gene (editing)', 'gene AND editing'],
    ['"gene editing" COVID-19', '"gene editing" AND "COVID-19"'],
    // It works from left to right too, so the usual order has to be spelled out.
    ['a1 OR b1 AND c1', 'a1 OR (b1 AND c1)'],
    ['a1 AND b1 OR c1 d1', '(a1 AND b1) OR (c1 AND d1)'],
    ['a1 OR b1 OR c1', 'a1 OR b1 OR c1'],
    ['(a1 OR b1) AND c1', '(a1 OR b1) AND c1'],
    ['a1 AND (b1 OR (c1 AND NOT d1))', 'a1 AND (b1 OR (c1 AND NOT d1))'],
    ['a1 NOT (b1 OR c1) d1', 'a1 AND NOT (b1 OR c1) AND d1'],
    ['((a1))', 'a1'],
    ['a1 & b1 "" AND c1', 'a1 AND b1 AND c1'],
    ['"a1 AND" OR "NOT (b1"', '"a1 AND" OR "NOT (b1"'],
  ])('sends %j as %j', async (text, sent) => {
    expect(await sentFor(text, 'advanced')).toBe(sent);
  });

  /** Any well-formed expression over the words w0 to w3, with the set of words that makes it true. */
  const { expression } = fc.letrec<{ expression: string }>((tie) => ({
    expression: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      fc.constantFrom('w0', 'w1', 'w2', 'w3'),
      fc
        .tuple(
          tie('expression'),
          fc.constantFrom(' AND ', ' OR ', ' AND NOT ', ' '),
          tie('expression'),
        )
        .map(([left, operator, right]) => `(${left})${operator}(${right})`),
    ),
  }));

  /** Whether `text` holds for `words`, by JavaScript's own reading of the same expression. */
  const holds = (text: string, words: ReadonlySet<string>): boolean => {
    const code = text
      .replace(/\)\s+\(/g, ') && (')
      .replaceAll('AND', '&&')
      .replaceAll('OR', '||')
      .replaceAll('NOT', '!')
      .replace(/w\d/g, (word) => String(words.has(word)));
    return new Function(`return ${code};`)() as boolean;
  };

  /** What stands at each level of parentheses, with every group inside it as an x. */
  const levelsOf = (text: string): string[] => {
    const inner = /\(([^()]*)\)/.exec(text);
    return inner ? [inner[1] ?? '', ...levelsOf(text.replace(inner[0], 'x'))] : [text];
  };

  it('keeps the meaning of an expression, whatever its nesting', async () => {
    await fc.assert(
      fc.asyncProperty(
        expression,
        fc.uniqueArray(fc.constantFrom('w0', 'w1', 'w2', 'w3')),
        async (text, words) => {
          const sent = String(await sentFor(text, 'advanced'));
          expect(holds(sent, new Set(words))).toBe(holds(text, new Set(words)));
          // Two operators in one pair of parentheses would be read from left to right.
          for (const level of levelsOf(sent)) expect(level).not.toMatch(/ AND .* OR | OR .* AND /);
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe('text that has no one reading', () => {
  it.each<{ operator: Operator; says: string; text: string }>([
    { operator: 'and', text: '"gene editing', says: 'double quote' },
    { operator: 'or', text: 'gene" editing', says: 'double quote' },
    { operator: 'advanced', text: '"gene" AND "editing', says: 'double quote' },
    { operator: 'and', text: '“gene editing', says: 'double quote' },
    { operator: 'and', text: '*', says: 'no word' },
    { operator: 'and', text: '\\', says: 'no word' },
    { operator: 'or', text: '""', says: 'no word' },
    { operator: 'or', text: '()', says: 'no word' },
    { operator: 'and', text: 'or', says: 'no word' },
    { operator: 'advanced', text: '" - "', says: 'no word' },
    { operator: 'and', text: 'cancer NOT breast', says: 'NOT' },
    { operator: 'and', text: 'CRISPR OR TALEN', says: 'OR' },
    { operator: 'or', text: 'CRISPR AND TALEN', says: 'AND' },
    { operator: 'advanced', text: 'gene editing AND', says: 'nothing after' },
    { operator: 'advanced', text: 'gene not', says: 'nothing after' },
    { operator: 'advanced', text: '(gene OR) editing', says: 'nothing after' },
    { operator: 'advanced', text: 'AND gene', says: 'nothing before' },
    { operator: 'advanced', text: '(OR gene)', says: 'nothing before' },
    { operator: 'advanced', text: 'gene AND AND editing', says: 'side by side' },
    { operator: 'advanced', text: 'gene OR NOT editing', says: 'side by side' },
    { operator: 'advanced', text: 'gene NOT NOT editing', says: 'side by side' },
    { operator: 'advanced', text: 'NOT gene', says: 'NOT' },
    { operator: 'advanced', text: 'CRISPR AND (NOT gene)', says: 'NOT' },
    { operator: 'advanced', text: '()', says: 'empty' },
    { operator: 'advanced', text: 'gene AND ()', says: 'empty' },
    { operator: 'advanced', text: '(gene OR editing', says: 'never closed' },
    { operator: 'advanced', text: 'gene AND (', says: 'never closed' },
    { operator: 'advanced', text: 'CRISPR) AND retina', says: 'never opened' },
    { operator: 'advanced', text: ')', says: 'never opened' },
  ])('refuses $text under $operator without a request', async ({ operator, says, text }) => {
    const error = await refusal(text, operator);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_text' },
    });
    expect(error.message).toContain(says);
    expect(nih.requests).toEqual([]);
  });

  it('names the operator setting that reads what was written', async () => {
    expect((await refusal('cancer NOT breast', 'and')).message).toContain(
      'text_operator "advanced"',
    );
  });
});

describe('any text', () => {
  const noise = fc.string({
    unit: fc.constantFrom(
      'a',
      'B',
      '7',
      'é',
      '"',
      '(',
      ')',
      '\\',
      '-',
      ',',
      ' ',
      '’',
      ' AND ',
      ' or ',
      ' NOT ',
    ),
    maxLength: 14,
  });

  it('is refused or reaches NIH with its quotes and parentheses in order', async () => {
    await fc.assert(
      fc.asyncProperty(
        noise.filter((text) => text.trim() !== ''),
        fc.constantFrom<Operator>('and', 'or', 'advanced'),
        async (text, operator) => {
          const before = nih.requests.length;
          nih.projects([]);
          const outcome = await settle(
            searchWith({ text, text_operator: operator, award_amount_min: ++asked }).then(
              () => 'sent',
              (error) => error.data?.reason,
            ),
          );
          if (outcome !== 'sent') {
            expect(outcome).toBe('invalid_text');
            expect(nih.requests).toHaveLength(before);
            return;
          }
          const search = nih.requests.at(-1)?.body.criteria.advanced_text_search as {
            search_text: string;
          };
          const bare = search.search_text.replace(/"[^"]*[\p{L}\p{N}][^"]*"/gu, 'x');
          expect(bare).not.toMatch(/["\\]|\(\s*\)/);
          let depth = 0;
          for (const character of bare) {
            depth += character === '(' ? 1 : character === ')' ? -1 : 0;
            expect(depth).toBeGreaterThanOrEqual(0);
          }
          expect(depth).toBe(0);
          expect(bare).not.toMatch(
            /^\s*(AND|OR|NOT)\b|\b(AND|OR|NOT)\s*$|\b(OR|NOT) (AND|OR|NOT)\b/,
          );
        },
      ),
      { numRuns: 150 },
    );
  });
});
