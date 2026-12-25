/**
 * @fileoverview Organization names by the source's own rules: the spellings a whole name is sent in, which names a
 * value finds, and the values that several organizations answer to.
 * @module tests/mcp-server/tools/organization-names.test
 */

import { describe, expect, it } from 'vitest';
import {
  exactSpellings,
  expandOrgNames,
  nameFinder,
  sharedNames,
  stripAccents,
} from '@/mcp-server/tools/organization-names.js';
import { cpuStopwatch } from '../../helpers/cpu.js';

describe('exactSpellings', () => {
  it.each([
    { name: 'GULLHAVEN', sent: ['GULLHAVEN', 'GULLHAVEN '] },
    {
      name: 'VA MEDICAL CENTER',
      sent: ['VA MEDICAL CENTER', 'VA  MEDICAL CENTER', 'VA MEDICAL  CENTER', 'VA MEDICAL CENTER '],
    },
    {
      name: 'VA  MEDICAL CENTER',
      sent: ['VA  MEDICAL CENTER', 'VA MEDICAL CENTER', 'VA MEDICAL  CENTER', 'VA MEDICAL CENTER '],
    },
    {
      // Two gaps are doubled on file, which only the name as typed can find.
      name: 'TIDE  AND  GULL',
      sent: [
        'TIDE  AND  GULL',
        'TIDE AND GULL',
        'TIDE  AND GULL',
        'TIDE AND  GULL',
        'TIDE AND GULL ',
      ],
    },
  ])('of "$name" are the ones it can be on file in', ({ name, sent }) => {
    expect(exactSpellings(name)).toEqual(sent);
  });

  it('stop at the text itself once it is too long for a name', () => {
    const words = (length: number) => 'A '.repeat(length / 2 - 1).concat('AB');
    expect(words(120)).toHaveLength(120);
    // Itself, 59 doubled spaces, and one at the end.
    expect(exactSpellings(words(120))).toHaveLength(61);
    expect(exactSpellings(words(122))).toEqual([words(122)]);
  });
});

describe('expandOrgNames', () => {
  it('keeps plain ASCII names unchanged and adds accent-stripped forms once', () => {
    expect(expandOrgNames(['WESTERMOOR COLLEGE'])).toEqual(['WESTERMOOR COLLEGE']);
    expect(expandOrgNames(['Université de Montréal'])).toEqual([
      'Université de Montréal',
      'Universite de Montreal',
    ]);
    expect(expandOrgNames(['Université de Montréal', 'Universite de Montreal'])).toEqual([
      'Université de Montréal',
      'Universite de Montreal',
    ]);
  });
});

describe('nameFinder', () => {
  it('compares whole names without case and repeated spaces', () => {
    const find = nameFinder('Va  Medical Center', 'exact');
    expect(['VA MEDICAL CENTER', 'VA MEDICAL  CENTER', 'va medical center '].every(find)).toBe(
      true,
    );
    expect(['OMAHA VA MEDICAL CENTER', 'VA MEDICAL', 'MEDICAL CENTER VA'].some(find)).toBe(false);
  });

  it('finds the starts of words in any order', () => {
    const find = nameFinder('Univ  westermoor', 'contains');
    expect(['UNIVERSITY OF WESTERMOOR', 'WESTERMOOR STATE  UNIVERSITY'].every(find)).toBe(true);
    expect(['WESTERMOOR COLLEGE', 'EAST-WESTERMOOR UNIVERSITY'].some(find)).toBe(false);
  });

  it('folds accents for both exact and contains matching', () => {
    expect(nameFinder('Université de Montréal', 'exact')('UNIVERSITE DE MONTREAL')).toBe(true);
    expect(nameFinder('Universite de Montreal', 'exact')('UNIVERSITÉ DE MONTRÉAL')).toBe(true);
    expect(nameFinder('Université Montréal', 'contains')('UNIVERSITE DE MONTREAL')).toBe(true);
    expect(nameFinder('École', 'contains')('ECOLE POLYTECHNIQUE')).toBe(true);
  });
});

describe('sharedNames', () => {
  const names = [
    'WESTERMOOR UNIVERSITY',
    'UNIVERSITY OF WESTERMOOR',
    null,
    'UNIVERSITY OF WESTERMOOR',
    'GULLHAVEN COLLEGE',
    'EAST WESTERMOOR UNIVERSITY',
  ];
  const WESTERMOOR = [
    { name: 'UNIVERSITY OF WESTERMOOR', awardYears: 2 },
    { name: 'EAST WESTERMOOR UNIVERSITY', awardYears: 1 },
    { name: 'WESTERMOOR UNIVERSITY', awardYears: 1 },
  ];
  const shared = (org_names: string[] | undefined, on: readonly (string | null)[] = names) =>
    sharedNames({ org_match: 'contains', org_names }, on);

  it('puts values that find the same organizations together, whoever has the most first', () => {
    expect(
      shared(['Westermoor  University', 'GULLHAVEN', 'University of Westermoor', 'EAST']),
    ).toEqual([
      {
        values: ['Westermoor  University'],
        exact: ['Westermoor  University'],
        organizations: WESTERMOOR,
      },
    ]);
    expect(shared(['University Westermoor', 'Westermoor Univ', 'WESTERMOOR'])).toEqual([
      {
        values: ['University Westermoor', 'Westermoor Univ', 'WESTERMOOR'],
        exact: [],
        organizations: WESTERMOOR,
      },
    ]);
  });

  it('keeps values apart that find different ones', () => {
    const on = [...names, 'WESTERMOOR COLLEGE'];
    expect(shared(['WESTERMOOR', 'WESTERMOOR UNIVERSITY'], on)).toMatchObject([
      { values: ['WESTERMOOR'], organizations: { length: 4 } },
      { values: ['WESTERMOOR UNIVERSITY'], organizations: { length: 3 } },
    ]);
  });

  it('takes one value typed twice as one, and names that differ in case alone as one', () => {
    expect(shared(['WESTERMOOR', 'Westermoor '])).toMatchObject([{ values: { length: 1 } }]);
    expect(shared(['TIDE'], ['TIDE LAB', 'Tide Lab', 'TIDE  LAB'])).toEqual([]);
  });

  it('matches accented values against plain names and treats accented/plain duplicates as one', () => {
    const on = ['UNIVERSITE DE MONTREAL', 'ECOLE DE MONTREAL'];
    expect(shared(['Montréal', 'Montreal'], on)).toEqual([
      {
        values: ['Montreal'],
        exact: [],
        organizations: [
          { name: 'ECOLE DE MONTREAL', awardYears: 1 },
          { name: 'UNIVERSITE DE MONTREAL', awardYears: 1 },
        ],
      },
    ]);
    expect(shared(['Université de Montréal'], on)).toEqual([]);
  });

  it.each([
    { name: 'there are no values', given: undefined, on: names },
    { name: 'there are no rows', given: ['WESTERMOOR'], on: [] },
    { name: 'no row names an organization', given: ['WESTERMOOR'], on: [null, null] },
    { name: 'a value finds one name', given: ['GULLHAVEN', 'EAST'], on: names },
    { name: 'a value finds nothing', given: ['LAKEHOLLOW'], on: names },
  ])('finds none when $name', ({ given, on }) => {
    expect(shared(given, on)).toEqual([]);
  });

  it('finds none among whole names', () => {
    const org_names = ['WESTERMOOR UNIVERSITY', 'UNIVERSITY OF WESTERMOOR'];
    expect(sharedNames({ org_match: 'exact', org_names }, names)).toEqual([]);
  });
});

describe('a value of any length', () => {
  /** Each keeps the comparison going for as long as a text of its kind can. */
  const SHAPES = {
    'one word over and over': (length: number) => 'W '.repeat(length / 2),
    'words that all differ': (length: number) =>
      Array.from({ length: length / 6 }, (_, index) => `W${index}`).join(' '),
    'one long word': (length: number) => 'W'.repeat(length),
    'spaces between two words': (length: number) => `W${' '.repeat(length)}W`,
    'combining accent pile': (length: number) => `a${'\u0301\u0323'.repeat(length / 2)}`,
    'precomposed accents': (length: number) =>
      'Université de Montréal '.repeat(Math.ceil(length / 23)).slice(0, length),
    'section line breaks': (length: number) => `${'§1 x'.repeat(length / 4)}\ny`,
    'crlf spaces': (length: number) => '  \r\n'.repeat(length / 4),
  };
  const names = Array.from({ length: 600 }, (_, index) => `WESTERMOOR WING ${index}`);

  it.each(Object.keys(SHAPES) as (keyof typeof SHAPES)[])(
    'is compared with 600 names in a quarter of a second at most: %s',
    (shape) => {
      const value = SHAPES[shape](80_000);
      const cpuMs = cpuStopwatch();
      stripAccents(value);
      expandOrgNames([value]);
      exactSpellings(value);
      names.some(nameFinder(value, 'exact'));
      sharedNames({ org_match: 'contains', org_names: [value] }, names);
      expect(cpuMs()).toBeLessThan(250);
    },
  );
});
