/**
 * @fileoverview What NIH is sent for the text a caller types. The source drops a filter it can't read, or reads it
 * as something wider, and says so in neither case, so what arrives there is the thing to check.
 * @module tests/mcp-server/tools/search-text.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { possessivesIn, textSyntaxHints } from '@/mcp-server/tools/search-text.js';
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
    ['a decomposed accent', 'Sjo\u0308gren', 'Sj\u00f6gren'],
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

/** Both ways the source holds a word or phrase, whose apostrophe is written here as `'`. */
const either = (words: string) => `"${words}" OR "${words.replaceAll("'", '’')}"`;

describe('an apostrophe between two letters', () => {
  it.each([
    ['a straight one', "'"],
    ['a curly one', '’'],
    ['an opening curly one', '‘'],
    ['a reversed one', '‛'],
    ['a modifier letter', 'ʼ'],
    ['a fullwidth one', '＇'],
    ['a prime', '′'],
    ['a backtick', '`'],
    ['an acute accent', '´'],
  ])('is looked for straight and curly when typed as %s', async (_, typed) => {
    const text = `Parkinson${typed}s disease`;
    expect(await sentFor(text)).toBe(`("Parkinson's" OR "Parkinson’s") AND disease`);
    expect(await sentFor(text, 'or')).toBe(`"Parkinson's" OR "Parkinson’s" OR disease`);
    expect(await sentFor(text, 'advanced')).toBe(`("Parkinson's" OR "Parkinson’s") AND disease`);
  });

  it.each<[name: string, text: string, sent: string]>([
    ['a possessive alone', "Crohn's", `(${either("Crohn's")})`],
    ['a name', "O'Brien", `(${either("O'Brien")})`],
    ['a name in the possessive', "O'Brien's", `(${either("O'Brien's")})`],
    ['a contraction', "don't", `(${either("don't")})`],
    ['a letter beyond ASCII', "Sjögren's", `(${either("Sjögren's")})`],
    // This accent has no composed form, so the letter before the apostrophe ends in a mark.
    ['a letter with a loose accent', "x\u030c's", `(${either("x\u030c's")})`],
    ['a hyphen after it', "Parkinson's-like", `(${either("Parkinson's-like")})`],
    ['a hyphen before it', "non-Hodgkin's", `(${either("non-Hodgkin's")})`],
    ['a slash after it', "Alzheimer's/dementia", `(${either("Alzheimer's/dementia")})`],
    ['a question mark after it', "Crohn's?", `(${either("Crohn's?")})`],
    ['a phrase', '"Parkinson\'s disease"', `(${either("Parkinson's disease")})`],
    ['a phrase in curly quotes', '“Parkinson’s disease”', `(${either("Parkinson's disease")})`],
    // Two spellings and not four: the source mixes them in a handful of awards.
    [
      'two in one phrase',
      '"Alzheimer\'s and Parkinson\'s"',
      `(${either("Alzheimer's and Parkinson's")})`,
    ],
    [
      'two in one phrase, typed in two ways',
      '"Alzheimer\'s and Parkinson’s"',
      `(${either("Alzheimer's and Parkinson's")})`,
    ],
    [
      'two words',
      "Alzheimer's Parkinson's gait",
      `(${either("Alzheimer's")}) AND (${either("Parkinson's")}) AND gait`,
    ],
    ['parentheses around it', "(Parkinson's) gait", `(${either("Parkinson's")}) AND gait`],
    ['a comma after it', "Crohn's, colitis", `(${either("Crohn's")}) AND colitis`],
    // The one after a digit stays as typed. The source splits the word there.
    [
      'a prime in the same phrase',
      '"5\'-UTR in Huntington\'s"',
      `("5'-UTR in Huntington's" OR "5'-UTR in Huntington’s")`,
    ],
    [
      'single quotes around a possessive',
      "'Parkinson's disease'",
      `("'Parkinson's" OR "'Parkinson’s") AND disease'`,
    ],
  ])('sends both spellings of %s', async (_, text, sent) => {
    expect(await sentFor(text)).toBe(sent);
  });

  it.each([
    ["5'-UTR", `"5'-UTR"`],
    ['5′-UTR', '"5′-UTR"'],
    ["3'UTR", `"3'UTR"`],
    ["1980's", `"1980's"`],
    ["Alzheimers'", "Alzheimers'"],
    ['Alzheimers’ care', "Alzheimers' care"],
    ["'marsh birds'", "'marsh birds'"],
    ["''marsh''", "''marsh''"],
    ["rock 'n roll", "rock 'n roll"],
    ['´marsh` ′birds′', '´marsh` ′birds′'],
  ])('leaves %j as it was, whose apostrophe has no letter on one side', async (text, sent) => {
    expect(await sentFor(text)).toBe(sent);
  });

  it.each([
    ["dopamine NOT Parkinson's", `dopamine AND NOT (${either("Parkinson's")})`],
    ["dopamine AND NOT (Parkinson's)", `dopamine AND NOT (${either("Parkinson's")})`],
    ["(Parkinson's OR Parkinson) disease", `((${either("Parkinson's")}) OR Parkinson) AND disease`],
    [
      '("Parkinson\'s disease" OR "Parkinson disease") NOT gait',
      `((${either("Parkinson's disease")}) OR "Parkinson disease") AND NOT gait`,
    ],
    [
      "Crohn's OR colitis AND children's",
      `(${either("Crohn's")}) OR (colitis AND (${either("children's")}))`,
    ],
  ])('keeps both spellings of %j together among operators', async (text, sent) => {
    expect(await sentFor(text, 'advanced')).toBe(sent);
  });

  it('sends two spellings for each of ten words, and no more', async () => {
    const names = 'Parkinson Alzheimer Crohn Huntington Down Hodgkin Wilson Graves Addison Cushing'
      .split(' ')
      .map((name) => `${name}'s`);
    const text = names.join(' ');
    expect(await sentFor(text, 'or')).toBe(names.map(either).join(' OR '));
    expect(await sentFor(text)).toBe(names.map((name) => `(${either(name)})`).join(' AND '));
    expect(await sentFor(text, 'advanced')).toBe(await sentFor(text));
  });

  it('asks NIH the same whichever way an accent was typed', async () => {
    expect(await sentFor("Sjo\u0308gren's")).toBe(await sentFor("Sj\u00f6gren's"));
  });
});

describe('possessivesIn', () => {
  it.each<[text: string, found: ReturnType<typeof possessivesIn>]>([
    ["Parkinson's disease", [{ typed: "Parkinson's", plain: 'Parkinson', words: ["Parkinson's"] }]],
    ['Parkinson’s', [{ typed: "Parkinson's", plain: 'Parkinson', words: ["Parkinson's"] }]],
    [
      '"Parkinson\'s disease"',
      [
        {
          typed: '"Parkinson\'s disease"',
          plain: '"Parkinson disease"',
          words: ["Parkinson's"],
        },
      ],
    ],
    [
      '"Alzheimer\'s and Parkinson\'s"',
      [
        {
          typed: '"Alzheimer\'s and Parkinson\'s"',
          plain: '"Alzheimer and Parkinson"',
          words: ["Alzheimer's", "Parkinson's"],
        },
      ],
    ],
    // The source splits a word at its hyphen, so what stands before it is a word of its own there.
    [
      "Parkinson's-like",
      [{ typed: "Parkinson's-like", plain: 'Parkinson-like', words: ["Parkinson's"] }],
    ],
    ["O'Brien's", [{ typed: "O'Brien's", plain: "O'Brien", words: ["O'Brien's"] }]],
    ["'Crohn's?'", [{ typed: "Crohn's", plain: 'Crohn', words: ["Crohn's"] }]],
    ["CROHN'S", [{ typed: "CROHN'S", plain: 'CROHN', words: ["CROHN'S"] }]],
  ])('finds %j', (text, found) => {
    expect(possessivesIn(text)).toEqual(found);
  });

  it('lists a word once, however often and in whatever case it stands there', () => {
    expect(
      possessivesIn("Crohn's crohn's? (CROHN'S OR colitis) NOT 'Crohn’s'").map(
        ({ typed }) => typed,
      ),
    ).toEqual(["Crohn's"]);
  });

  it.each([
    'Parkinson disease',
    "O'Brien",
    "Alzheimers'",
    "1980's",
    "5'-UTR",
    "don't",
    "'marsh birds'",
  ])('finds nothing in %j', (text) => {
    expect(possessivesIn(text)).toEqual([]);
  });

  it.each([
    "Parkinson's OR Parkinson",
    "PARKINSON'S OR parkinson",
    "parkinson's OR PARKINSON",
    '"Parkinson\'s disease" OR "Parkinson disease"',
    "Parkinson's-like OR Parkinson-like",
    "dopamine NOT (Parkinson's OR Parkinson)",
  ])('finds nothing in %j, which has the plain form too', (text) => {
    expect(possessivesIn(text)).toEqual([]);
  });

  it('goes on naming the words whose plain form is missing', () => {
    expect(possessivesIn("Crohn's OR Crohn OR Parkinson's").map(({ words }) => words)).toEqual([
      ["Parkinson's"],
    ]);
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

  describe('since its parentheses are nested too deep', () => {
    const nested = (depth: number, inner = 'gene') =>
      `${'('.repeat(depth)}${inner}${')'.repeat(depth)}`;
    /** Every level holds two words, so that none can be left out. */
    const compound = (depth: number) => `${'(marsh OR '.repeat(depth)}gene${')'.repeat(depth)}`;

    it('goes through at 100 levels', async () => {
      expect(await sentFor(nested(100), 'advanced')).toBe('gene');
      expect(await sentFor(`${nested(100)} ${nested(100)}`, 'advanced')).toBe('gene AND gene');
      expect(await sentFor(`tidal AND ${compound(100)}`, 'advanced')).toBe(
        `tidal AND ${compound(100)}`,
      );
    });

    it.each([
      ['101 levels', nested(101)],
      ['101 levels of two words each', compound(101)],
      ['40,000 levels', nested(40_000)],
      ['40,000 levels of two words each', compound(40_000)],
      ['80,000 parentheses that are never closed', '('.repeat(80_000)],
    ])('is refused at %s, with the limit named', async (_, text) => {
      const error = await refusal(text, 'advanced');
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'invalid_text' },
      });
      expect(error.message).toBe(
        "text can't be searched: its parentheses are nested more than 100 deep.",
      );
      expect(nih.requests).toEqual([]);
    });

    it('is no reason where parentheses mean nothing', async () => {
      expect(await sentFor(nested(40_000), 'and')).toBe('gene');
      expect(await sentFor(nested(40_000), 'or')).toBe('gene');
    });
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

describe('textSyntaxHints', () => {
  it.each([
    'cancer -breast',
    'cancer !breast',
    '-breast cancer',
    '!breast cancer',
    '(-breast)',
    '(!breast)',
    'cancer -"breast cancer"',
    'cancer !"breast cancer"',
    '-"breast cancer"',
    '(-"breast cancer")',
    'cancer -19',
    'cancer AND -breast',
    'cancer -(breast)',
    'cancer !(breast)',
    '-(breast OR prostate)',
    'cancer -("breast cancer")',
  ])('detects exclusion sign in %j', (text) => {
    expect(textSyntaxHints(text)).toEqual({ hasExclusionSign: true, hasWildcard: false });
  });

  it.each([
    'immunotherap*',
    'neuro*',
    '*kinase',
    'gene*',
    'tum?r',
    '(neuro*)',
    '"immunotherap* trial"',
    '"*kinase inhibitor"',
    '"tum?r biology"',
  ])('detects wildcard in %j', (text) => {
    expect(textSyntaxHints(text)).toEqual({ hasExclusionSign: false, hasWildcard: true });
  });

  it.each(['immunotherap* -breast', 'cancer !breast tum?r', '-"immunotherap* trial"'])(
    'detects both exclusion sign and wildcard in %j',
    (text) => {
      expect(textSyntaxHints(text)).toEqual({ hasExclusionSign: true, hasWildcard: true });
    },
  );

  it.each([
    'What drives metastasis?',
    'p53?',
    'HLA-A*02:01',
    'CYP2D6*4',
    'APOE*E4',
    '(-)-epigallocatechin',
    '(+)-catechin',
    'cancer -()',
    'cancer -(-)',
    'cancer - (breast)',
    'cancer - breast',
    '"cancer -breast"',
    '"cancer !breast"',
    'cancer * breast',
    'cancer -""',
    'cancer -"   " "breast"',
    'CD4+',
    'Ca2+',
    'COVID-19',
    'beta-1',
    'alpha-1',
    'T-cell',
    '(1-4)',
    "3'-UTR",
  ])('triggers neither flag for %j', (text) => {
    expect(textSyntaxHints(text)).toEqual({ hasExclusionSign: false, hasWildcard: false });
  });

  describe('linear-time scaling (5k -> 320k)', () => {
    const SMALL = 5_000;
    const LARGE = 320_000;
    const SCALE = LARGE / SMALL;

    function cpuMicros(run: () => void): number {
      const before = process.threadCpuUsage();
      run();
      const { system, user } = process.threadCpuUsage(before);
      return system + user;
    }

    const SHAPES = {
      'standalone dashes': (n: number) => '- '.repeat(Math.floor(n / 2)),
      'stereochemical (-)- runs': (n: number) => `${'(-)-'.repeat(Math.floor(n / 4))}a`,
      'empty quoted exclusion': (n: number) => `-"${' '.repeat(n)}"`,
      'internal allele stars': (n: number) => 'a*b '.repeat(Math.floor(n / 4)),
      'trailing question marks': (n: number) => 'a? '.repeat(Math.floor(n / 3)),
      'section line breaks': (n: number) => `${'§1 x'.repeat(Math.floor(n / 4))}\ny`,
      'crlf spaces': (n: number) => '  \r\n'.repeat(Math.floor(n / 4)),
    } as const;

    it.each(Object.keys(SHAPES) as (keyof typeof SHAPES)[])(
      'scales linearly for %s',
      (shape) => {
        const small = SHAPES[shape](SMALL);
        const large = SHAPES[shape](LARGE);

        textSyntaxHints(small);

        let smallUs = 0;
        let largeUs = 0;
        let rounds = 0;
        while (rounds < 4 || smallUs < 5_000) {
          smallUs += cpuMicros(() => {
            for (let i = 0; i < SCALE; i++) textSyntaxHints(small);
          });
          largeUs += cpuMicros(() => {
            textSyntaxHints(large);
          });
          rounds += 1;
          if (rounds >= 32) break;
        }

        const perCallRatio = (largeUs / Math.max(smallUs, 1)) * SCALE;
        expect(perCallRatio).toBeLessThan(256);
      },
      0,
    );
  });
});
