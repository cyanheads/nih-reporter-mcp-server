/**
 * @fileoverview The notices that searches and analyses share: values nothing matched, organization names that
 * several organizations answer to, names given only in the possessive, subprojects left out, and years without an
 * award where spending categories are among the filters.
 * @module tests/mcp-server/tools/input-notes-notices.test
 */

import { describe, expect, it } from 'vitest';
import {
  emptyYearsNotice,
  leftOutNotice,
  possessiveNotice,
  renderNotice,
  sharedNamesNotice,
  sharedOpportunitiesNotice,
  textSyntaxNotice,
  unmatchedNotice,
} from '@/mcp-server/tools/input-notes.js';

describe('unmatchedNotice', () => {
  const PARENTS = { includesSubprojects: false };

  it('has nothing to say when every value matched', () => {
    expect(unmatchedNotice([], PARENTS)).toEqual([]);
  });

  it.each([
    { name: 'one value', values: ['ST JUDE'], listed: '"ST JUDE"' },
    { name: 'two values', values: ['ST JUDE', 'CANADIA'], listed: '"ST JUDE", "CANADIA"' },
    {
      name: 'a value with quotes and commas of its own',
      values: ['SMITH, "JR", & CO'],
      listed: '"SMITH, "JR", & CO"',
    },
  ])('names $name', ({ listed, values }) => {
    const items = values.map((value) => ({ filter: 'org_names', value }));
    expect(unmatchedNotice(items, PARENTS)).toEqual([
      `Nothing in this set matches ${listed}. Any other filter may have left its awards out. Otherwise check the spelling, and for an organization search one distinctive word of its name alone.`,
    ]);
  });
});

describe('unmatchedNotice on profile ids', () => {
  const ids = (...values: string[]) => values.map((value) => ({ filter: 'pi_profile_ids', value }));

  it.each([
    {
      name: 'one',
      items: ids('12345'),
      parents:
        'No award in this set names profile id 12345. RePORTER may name the person only on subprojects or outside any other filter, or may not hold the id.',
      all: 'No award in this set names profile id 12345. RePORTER may name the person only outside any other filter, or may not hold the id.',
    },
    {
      name: 'one given twice',
      items: ids('12345', '12345'),
      parents:
        'No award in this set names profile id 12345. RePORTER may name the person only on subprojects or outside any other filter, or may not hold the id.',
      all: 'No award in this set names profile id 12345. RePORTER may name the person only outside any other filter, or may not hold the id.',
    },
    {
      name: 'three',
      items: ids('1', '22', '333'),
      parents:
        'No award in this set names profile id 1, 22, or 333. RePORTER may name these people only on subprojects or outside any other filter, or may not hold the ids.',
      all: 'No award in this set names profile id 1, 22, or 333. RePORTER may name these people only outside any other filter, or may not hold the ids.',
    },
  ])('gives them a sentence of their own: $name', ({ all, items, parents }) => {
    expect(unmatchedNotice(items, { includesSubprojects: false })).toEqual([parents]);
    expect(unmatchedNotice(items, { includesSubprojects: true })).toEqual([all]);
  });

  it('puts them after the other values, which it never mixes them with', () => {
    const items = [...ids('12345'), { filter: 'org_names', value: 'GULLHAVEN' }];
    const [others, people, ...rest] = unmatchedNotice(items, { includesSubprojects: false });
    expect(others).toMatch(/^Nothing in this set matches "GULLHAVEN"\. /);
    expect(people).toMatch(/^No award in this set names profile id 12345\. /);
    expect(rest).toEqual([]);
  });
});

describe('leftOutNotice', () => {
  const HOW_TO_LIST =
    'as in nihreporter_get_pi_portfolio. To list them, call nihreporter_search_projects with the same filters and include_subprojects true.';

  it.each<{ count: number | null; ids: number[]; says: string[] }>([
    { count: 0, ids: [1, 2], says: [] },
    {
      count: 1,
      ids: [1],
      says: [
        `Subprojects that name this investigator are not counted (1 award-year), ${HOW_TO_LIST}`,
      ],
    },
    {
      count: 1065,
      ids: [1, 2],
      says: [
        `Subprojects that name these investigators are not counted (1,065 award-years), ${HOW_TO_LIST}`,
      ],
    },
    {
      count: null,
      ids: [1, 1],
      says: [
        "Subprojects that name this investigator are not counted, and RePORTER didn't say how many there are.",
      ],
    },
  ])('says what is left out: $count for $ids', ({ count, ids, says }) => {
    expect(leftOutNotice(count, ids)).toEqual(says);
  });
});

describe('sharedNamesNotice', () => {
  const HOW_TO_CHOOSE =
    'To keep only some of them, send their full names in org_names with org_match "exact".';
  const WHOLE = { isWholeSet: true, seeAll: 'SEE ALL.' };
  const PAGE = { isWholeSet: false, seeAll: 'SEE ALL.' };
  const orgs = (...names: string[]) =>
    names.map((name, index) => ({ name, awardYears: 1200 - index }));

  it('has nothing to say when no value finds several', () => {
    expect(sharedNamesNotice([], WHOLE)).toEqual([]);
  });

  it('names two as a pair, in the words for a page or for the whole set', () => {
    const shared = [{ values: ['TIDE'], exact: [], organizations: orgs('TIDE LAB', 'TIDE INN') }];
    expect(sharedNamesNotice(shared, WHOLE)).toEqual([
      '"TIDE" matches 2 organizations: TIDE LAB (1,200 award-years) and TIDE INN (1,199).',
      HOW_TO_CHOOSE,
    ]);
    expect(sharedNamesNotice(shared, PAGE)).toEqual([
      'On this page alone, "TIDE" matches 2 organizations: TIDE LAB and TIDE INN.',
      HOW_TO_CHOOSE,
    ]);
  });

  it.each([
    { exact: ['TIDE LAB'], says: ['One of them has exactly the name "TIDE LAB".'] },
    {
      exact: ['TIDE LAB', 'LAB TIDE'],
      says: ['2 of them have exactly the names "TIDE LAB" and "LAB TIDE".'],
    },
    { exact: [], says: [] },
  ])('gives values that find the same ones a sentence together: $exact', ({ exact, says }) => {
    const shared = [
      { values: ['TIDE LAB', 'LAB TIDE'], exact, organizations: orgs('LAB TIDE', 'TIDE LAB') },
    ];
    expect(sharedNamesNotice(shared, WHOLE)).toEqual([
      '"TIDE LAB" and "LAB TIDE" match the same 2 organizations: LAB TIDE (1,200 award-years) and TIDE LAB (1,199).',
      ...says,
      HOW_TO_CHOOSE,
    ]);
  });

  it('gives values that find different ones a sentence each, and the advice once', () => {
    const long = Array.from({ length: 11 }, (_, index) => `GULL ${index + 10}`);
    const shared = [
      { values: ['TIDE'], exact: ['TIDE'], organizations: orgs('TIDE', 'TIDE INN') },
      { values: ['GULL'], exact: [], organizations: orgs(...long) },
      { values: ['GUL'], exact: [], organizations: orgs('GULP', ...long) },
    ];
    const sentences = sharedNamesNotice(shared, PAGE);
    expect(sentences.map((sentence) => sentence.replace(/: .*/, ': …'))).toEqual([
      'On this page alone, "TIDE" matches 2 organizations: …',
      'One of them has exactly that name.',
      'On this page alone, "GULL" matches 11 organizations: …',
      'SEE ALL.',
      'On this page alone, "GUL" matches 12 organizations: …',
      HOW_TO_CHOOSE,
    ]);
    expect(sentences[2]).toMatch(/GULL 19, and 1 more\.$/);
    expect(sentences[4]).toMatch(/GULL 18, and 2 more\.$/);
  });

  it('names exactly ten without a remainder', () => {
    const names = Array.from({ length: 10 }, (_, index) => `GULL ${index}`);
    const shared = [{ values: ['GULL'], exact: [], organizations: orgs(...names) }];
    expect(sharedNamesNotice(shared, PAGE)).toEqual([
      'On this page alone, "GULL" matches 10 organizations: GULL 0, GULL 1, GULL 2, GULL 3, GULL 4, GULL 5, GULL 6, GULL 7, GULL 8, and GULL 9.',
      HOW_TO_CHOOSE,
    ]);
  });

  it('quotes a name with a comma, which would read as two', () => {
    const shared = [
      { values: ['INC'], exact: [], organizations: orgs('TIDE LAB, INC', 'GULL INC') },
    ];
    expect(sharedNamesNotice(shared, PAGE)[0]).toBe(
      'On this page alone, "INC" matches 2 organizations: "TIDE LAB, INC" and GULL INC.',
    );
  });
});

describe('possessiveNotice', () => {
  const OPENING =
    "RePORTER takes a word with 's and the same word without it for two different ones, and text has only the first.";

  it.each<{ add: string; name: string; text: string; write: string }>([
    {
      name: 'a word',
      text: "Parkinson's disease",
      write: "(Parkinson's OR Parkinson)",
      add: "Parkinson's, add Parkinson",
    },
    {
      name: 'a phrase',
      text: '"Parkinson\'s disease" gait',
      write: '("Parkinson\'s disease" OR "Parkinson disease")',
      add: 'Parkinson\'s, add "Parkinson disease"',
    },
    {
      name: 'a word typed twice',
      text: "Parkinson's gait parkinson’s",
      write: "(Parkinson's OR Parkinson)",
      add: "Parkinson's, add Parkinson",
    },
    {
      name: 'two words',
      text: "Crohn's Alzheimer's",
      write: "(Crohn's OR Crohn) and (Alzheimer's OR Alzheimer)",
      add: "Crohn's and Alzheimer's, add Crohn and Alzheimer",
    },
    {
      name: 'two words in one phrase',
      text: '"Alzheimer\'s and Parkinson\'s"',
      write: '("Alzheimer\'s and Parkinson\'s" OR "Alzheimer and Parkinson")',
      add: 'Alzheimer\'s and Parkinson\'s, add "Alzheimer and Parkinson"',
    },
    {
      name: 'only the word whose plain form is missing',
      text: "Crohn's Crohn Down's",
      write: "(Down's OR Down)",
      add: "Down's, add Down",
    },
  ])('says what to write for $name', ({ add, text, write }) => {
    const advanced = [
      `${OPENING} To cover both forms, write ${write} in text, with text_operator "advanced".`,
    ];
    expect(possessiveNotice({ text, text_operator: 'and' })).toEqual(advanced);
    expect(possessiveNotice({ text, text_operator: 'advanced' })).toEqual(advanced);
    expect(possessiveNotice({ text, text_operator: 'or' })).toEqual([
      `${OPENING} To cover both forms of ${add} to text.`,
    ]);
  });

  it('is gone once its advice is taken', () => {
    const text = '("Parkinson\'s disease" OR "Parkinson disease") gait';
    expect(possessiveNotice({ text, text_operator: 'advanced' })).toEqual([]);
    expect(possessiveNotice({ text: "Parkinson's PARKINSON", text_operator: 'or' })).toEqual([]);
  });

  it.each([undefined, '', 'Parkinson disease', "O'Brien", "Alzheimers'", "5'-UTR", "don't"])(
    'has nothing to say about %j',
    (text) => {
      for (const text_operator of ['and', 'or', 'advanced'] as const) {
        expect(possessiveNotice({ text, text_operator })).toEqual([]);
      }
    },
  );

  it('reads the same as Markdown', () => {
    const [notice = ''] = possessiveNotice({ text: "Crohn's", text_operator: 'and' });
    expect(renderNotice(notice).replaceAll('\\', '')).toBe(`> ${notice}`);
  });
});

describe('sharedOpportunitiesNotice', () => {
  const CLOSING =
    'RePORTER matches opportunity_numbers as substrings with * wildcards; send full opportunity numbers to narrow the set.';
  const WHOLE = { isWholeSet: true, seeAll: 'SEE ALL.' };
  const PAGE = { isWholeSet: false, seeAll: 'SEE ALL.' };
  const opps = (...numbers: string[]) =>
    numbers.map((number, index) => ({ number, awardYears: 500 - index }));

  it('has nothing to say when empty', () => {
    expect(sharedOpportunitiesNotice([], WHOLE)).toEqual([]);
  });

  it('names a single substring or wildcard match on the whole set or page', () => {
    const single = [{ values: ['AR-21-035'], opportunities: opps('PAR-21-035') }];
    expect(sharedOpportunitiesNotice(single, WHOLE)).toEqual([
      '"AR-21-035" matches PAR-21-035 (500 award-years).',
      CLOSING,
    ]);
    expect(sharedOpportunitiesNotice(single, PAGE)).toEqual([
      'On this page alone, "AR-21-035" matches PAR-21-035.',
      CLOSING,
    ]);
  });

  it('names multiple matches, caps at ten with remainder and seeAll, and leaves ten without remainder', () => {
    const ten = Array.from({ length: 10 }, (_, i) => `PA-20-18${i}`);
    expect(
      sharedOpportunitiesNotice([{ values: ['PA-20-18'], opportunities: opps(...ten) }], PAGE),
    ).toEqual([
      'On this page alone, "PA-20-18" matches 10 opportunity numbers: PA-20-180, PA-20-181, PA-20-182, PA-20-183, PA-20-184, PA-20-185, PA-20-186, PA-20-187, PA-20-188, and PA-20-189.',
      CLOSING,
    ]);

    const twelve = [...ten, 'PA-20-190', 'PA-20-191'];
    const sentences = sharedOpportunitiesNotice(
      [{ values: ['PA-20-1'], opportunities: opps(...twelve) }],
      WHOLE,
    );
    expect(sentences).toHaveLength(3);
    expect(sentences[0]).toMatch(
      /^"PA-20-1" matches 12 opportunity numbers: PA-20-180 \(500 award-years\), .* and 2 more\.$/,
    );
    expect(sentences[1]).toBe('SEE ALL.');
    expect(sentences[2]).toBe(CLOSING);
    expect(renderNotice(sentences.join(' ')).replaceAll('\\', '')).toBe(`> ${sentences.join(' ')}`);
  });
});

describe('textSyntaxNotice', () => {
  it.each([
    ['cancer not breast', 'and', 'not', 'NOT'],
    ['cancer Not breast', 'or', 'Not', 'NOT'],
    ['cancer,or;tumor', 'and', 'or', 'OR'],
    ['cancer (oR tumor)', 'and', 'oR', 'OR'],
  ] as const)('names the ignored operator in %j under %s', (text, text_operator, typed, op) => {
    const notices = textSyntaxNotice({ text, text_operator });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain(`"${typed}"`);
    expect(notices[0]).toContain(`${op} with text_operator "advanced"`);
  });

  it.each([
    ['a and b', 'or'],
    ['a or b', 'or'],
    ['a not b', 'advanced'],
    ['"a not b" or "c or d"', 'or'],
    ['a not-b', 'and'],
    ['marsh —birds', 'and'],
  ] as const)('leaves %j alone under %s', (text, text_operator) => {
    expect(textSyntaxNotice({ text, text_operator })).toEqual([]);
  });

  it('warns on exclusion signs, wildcards, and combines both cleanly', () => {
    const excl = textSyntaxNotice({ text: 'cancer -breast' });
    expect(excl).toHaveLength(1);
    expect(excl[0]).toContain('NOT');
    expect(excl[0]).toContain('text_operator "advanced"');

    const wild = textSyntaxNotice({ text: 'immunotherap*' });
    expect(wild).toHaveLength(1);
    expect(wild[0]).toMatch(/wildcard/i);
    expect(wild[0]).toContain('OR');

    const both = textSyntaxNotice({ text: 'immunotherap* -breast' });
    expect(both).toEqual([excl[0], wild[0]]);
    expect(renderNotice(both.join(' ')).replaceAll('\\', '')).toBe(`> ${both.join(' ')}`);
  });

  it.each([undefined, '', 'What drives metastasis?', 'HLA-A*02:01', '(-)-epigallocatechin'])(
    'returns empty for %j',
    (text) => {
      expect(textSyntaxNotice({ text })).toEqual([]);
    },
  );
});

describe('emptyYearsNotice', () => {
  const says = (years: string) => [
    `This set holds no award from ${years}. NIH assigns spending categories to its own awards only, from FY2008, after the year has closed, so an empty year can be missing data and not zero funding.`,
  ];
  const categories = { spending_categories: ['132'] };

  it.each([
    { name: 'one year', asked: [2023, 2024], held: [2024], named: 'FY2023' },
    { name: 'two years', asked: [2022, 2023, 2024], held: [2024, 2024], named: 'FY2022 or FY2023' },
    {
      name: 'three years',
      asked: [2007, 2006, 2005],
      held: [],
      named: 'FY2007, FY2006, or FY2005',
    },
    { name: 'a year asked for twice once', asked: [2023, 2023], held: [], named: 'FY2023' },
  ])('names $name', ({ asked, held, named }) => {
    expect(emptyYearsNotice({ ...categories, fiscal_years: asked }, held)).toEqual(says(named));
  });

  it.each([
    { name: 'every year asked for has an award', filters: { ...categories, fiscal_years: [2024] } },
    { name: 'no year was asked for', filters: categories },
    { name: 'the list of years is empty', filters: { ...categories, fiscal_years: [] } },
    { name: 'no category was asked for', filters: { fiscal_years: [2023] } },
    {
      name: 'the list of categories is empty',
      filters: { fiscal_years: [2023], spending_categories: [] },
    },
  ])('has nothing to say when $name', ({ filters }) => {
    expect(emptyYearsNotice(filters, [2024])).toEqual([]);
  });
});
