/**
 * @fileoverview Investigator names as callers type them: the criterion NIH is sent, and which of the people it
 * finds are the one meant. NIH matches parts of names, so most of what it returns is somebody else.
 * @module tests/mcp-server/tools/investigator-name.test
 */

import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { nameNotes, parseInvestigatorName } from '@/mcp-server/tools/investigator-name.js';
import type { NameCriterion } from '@/services/reporter/types.js';
import { cpuStopwatch } from '../../helpers/cpu.js';

type Part = string | null | undefined;

/** How a typed name fits a person on an award. */
const matchOf = (typed: string, [first_name, middle_name, last_name]: [Part, Part, Part]) =>
  parseInvestigatorName(typed).match({ first_name, last_name, middle_name });

/** Every reading NIH is sent for a typed name. */
const asks = (typed: string) => parseInvestigatorName(typed).criteria;

describe('what NIH is sent', () => {
  it.each<[string, NameCriterion]>([
    ['Marrowby, Quillon', { last_name: 'Marrowby', first_name: 'Quillon' }],
    ['Marrowby,Quillon', { last_name: 'Marrowby', first_name: 'Quillon' }],
    ['Marrowby, Quillon T', { last_name: 'Marrowby', first_name: 'Quillon', middle_name: 'T' }],
    ['Marrowby, Quillon T.', { last_name: 'Marrowby', first_name: 'Quillon', middle_name: 'T' }],
    ['Marrowby, Q.', { last_name: 'Marrowby', first_name: 'Q' }],
    ['Marrowby', { last_name: 'Marrowby' }],
    ['  Marrowby  ', { last_name: 'Marrowby' }],
    ['Marrowby,', { last_name: 'Marrowby' }],
    ['Marrowby, ', { last_name: 'Marrowby' }],
    [', Quillon', { first_name: 'Quillon' }],
    ['Quillon Marrowby', { any_name: 'Quillon Marrowby' }],
    ['Quillon   T.  Marrowby', { any_name: 'Quillon T Marrowby' }],
    ['Marrowby Q', { any_name: 'Marrowby Q' }],
    ['Q. Marrowby', { any_name: 'Q Marrowby' }],
    ['Marrowby,  Quillon   T', { last_name: 'Marrowby', first_name: 'Quillon', middle_name: 'T' }],
    ["O'Marrow, Anne-Lise", { last_name: "O'Marrow", first_name: 'Anne-Lise' }],
    ['Márquel, Zoë', { last_name: 'Márquel', first_name: 'Zoë' }],
    ['Łuszko', { last_name: 'Łuszko' }],
  ])('is one reading for %j', (typed, criterion) => {
    expect(asks(typed)).toEqual([criterion]);
  });

  const initials = { last_name: 'Marrowby', first_name: 'Q' };

  it.each<[string, NameCriterion[]]>([
    // NIH isn't asked for the second initial: a third of the people on file have no middle name.
    [
      'Marrowby QT',
      [
        initials,
        { last_name: 'QT', first_name: 'Marrowby' },
        { last_name: 'QT', middle_name: 'Marrowby' },
      ],
    ],
    [
      'QT Marrowby',
      [
        initials,
        { last_name: 'QT', first_name: 'Marrowby' },
        { last_name: 'QT', middle_name: 'Marrowby' },
      ],
    ],
    [
      'Marrowby QT.',
      [
        initials,
        { last_name: 'QT', first_name: 'Marrowby' },
        { last_name: 'QT', middle_name: 'Marrowby' },
      ],
    ],
    [
      'Marrowby QTR',
      [
        initials,
        { last_name: 'QTR', first_name: 'Marrowby' },
        { last_name: 'QTR', middle_name: 'Marrowby' },
      ],
    ],
    ['Marrowby, QT', [initials]],
    // Written apart they can't be a name.
    ['Marrowby Q.T.', [initials]],
    ['Marrowby Q. T.', [initials]],
    ['Marrowby Q T', [initials]],
    ['Q.T. Marrowby', [initials]],
    ['Q. T. Marrowby', [initials]],
    ['Q.-T. Marrowby', [initials]],
    ['Marrowby Q-T', [initials]],
    ['Marrowby, Q.T.', [initials]],
    ['Marrowby, Q. T.', [initials]],
    ['Marrowby, Q. T. R.', [initials]],
    [
      'Márquel ÉA',
      [
        { last_name: 'Márquel', first_name: 'É' },
        { last_name: 'ÉA', first_name: 'Márquel' },
        { last_name: 'ÉA', middle_name: 'Márquel' },
      ],
    ],
    [
      'van Marrow QT',
      [
        { last_name: 'van Marrow', first_name: 'Q' },
        { last_name: 'van-Marrow', first_name: 'Q' },
        { any_name: 'van Marrow QT' },
      ],
    ],
    // All in one case nothing tells initials from a short name, so both are asked for beside it.
    [
      'MARROWBY QT',
      [{ any_name: 'MARROWBY QT' }, { last_name: 'MARROWBY', first_name: 'Q', middle_name: 'T' }],
    ],
    [
      'qt marrowby',
      [{ any_name: 'qt marrowby' }, { last_name: 'marrowby', first_name: 'q', middle_name: 't' }],
    ],
    [
      'MARROWBY, QT',
      [
        { last_name: 'MARROWBY', first_name: 'QT' },
        { last_name: 'MARROWBY', first_name: 'Q', middle_name: 'T' },
      ],
    ],
    ['MARROWBY, Q.T.', [{ last_name: 'MARROWBY', first_name: 'Q', middle_name: 'T' }]],
    [
      'MARROWBY QTR',
      [{ any_name: 'MARROWBY QTR' }, { last_name: 'MARROWBY', first_name: 'Q', middle_name: 'T' }],
    ],
  ])('for the initials in %j is their first letter, or both in one case', (typed, criteria) => {
    expect(asks(typed)).toEqual(criteria);
  });

  it.each<[string, NameCriterion[]]>([
    // A short all-caps surname beside a mixed-case given name can match a middle name on file.
    [
      'Cijiang HE',
      [
        { last_name: 'Cijiang', first_name: 'H' },
        { last_name: 'HE', first_name: 'Cijiang' },
        { last_name: 'HE', middle_name: 'Cijiang' },
      ],
    ],
    [
      'HE Cijiang',
      [
        { last_name: 'Cijiang', first_name: 'H' },
        { last_name: 'HE', first_name: 'Cijiang' },
        { last_name: 'HE', middle_name: 'Cijiang' },
      ],
    ],
    [
      'James LEE',
      [
        { last_name: 'James', first_name: 'L' },
        { last_name: 'LEE', first_name: 'James' },
        { last_name: 'LEE', middle_name: 'James' },
      ],
    ],
  ])('for a short surname in capitals in %j asks first_name and middle_name', (typed, criteria) => {
    expect(asks(typed)).toEqual(criteria);
  });

  it.each<[string, NameCriterion[]]>([
    // Three letters with a vowel in them are a name far more often, and would bring in many other people.
    ['JOHN LEE', [{ any_name: 'JOHN LEE' }]],
    ['SMITH, ANN', [{ last_name: 'SMITH', first_name: 'ANN' }]],
    ['smith, amy', [{ last_name: 'smith', first_name: 'amy' }]],
    // Nor is a word initials beside a single letter, in small letters beside capitals, or past three.
    ['Wei X. LI', [{ any_name: 'Wei X LI' }]],
    ['He C', [{ any_name: 'He C' }]],
    ['Li X', [{ any_name: 'Li X' }]],
    ['Marrowby qt', [{ any_name: 'Marrowby qt' }]],
    ['Marrowby QTRS', [{ any_name: 'Marrowby QTRS' }]],
    ['Marrowby Q R S T', [{ any_name: 'Marrowby Q R S T' }]],
  ])('for %j is no initials', (typed, criteria) => {
    expect(asks(typed)).toEqual(criteria);
    expect(parseInvestigatorName(typed).initials).toBeNull();
  });

  it.each<[string, NameCriterion[]]>([
    [
      'Garcia Sastre, Adolfo',
      [
        { last_name: 'Garcia Sastre', first_name: 'Adolfo' },
        { last_name: 'Garcia-Sastre', first_name: 'Adolfo' },
      ],
    ],
    [
      'García-Sastre, Adolfo B.',
      [
        { last_name: 'García-Sastre', first_name: 'Adolfo', middle_name: 'B' },
        { last_name: 'García Sastre', first_name: 'Adolfo', middle_name: 'B' },
      ],
    ],
    ['Marrowby-Fenn', [{ last_name: 'Marrowby-Fenn' }, { last_name: 'Marrowby Fenn' }]],
    [
      'van der Marrow, Quillon',
      [
        { last_name: 'van der Marrow', first_name: 'Quillon' },
        { last_name: 'van-der Marrow', first_name: 'Quillon' },
        { last_name: 'van der-Marrow', first_name: 'Quillon' },
      ],
    ],
    // The words are matched one by one here, so only a hyphen can be in the way.
    ['Adolfo Garcia Sastre', [{ any_name: 'Adolfo Garcia Sastre' }]],
    [
      'Adolfo B. Garcia-Sastre',
      [
        { any_name: 'Adolfo B Garcia-Sastre' },
        { last_name: 'Garcia Sastre', first_name: 'Adolfo', middle_name: 'B' },
      ],
    ],
    [
      'Garcia-Sastre Adolfo',
      [{ any_name: 'Garcia-Sastre Adolfo' }, { last_name: 'Garcia Sastre', first_name: 'Adolfo' }],
    ],
  ])('for %j has the last name with and without its hyphen', (typed, criteria) => {
    expect(asks(typed)).toEqual(criteria);
  });

  it('is a last name of any length as typed, with no more spellings than NIH can be sent', () => {
    const long = Array.from({ length: 40 }, () => 'Marrow').join(' ');
    expect(asks(`${long}, Quillon`)).toEqual([{ last_name: long, first_name: 'Quillon' }]);
  });
});

describe('a mark that stands by itself', () => {
  it.each<[string, NameCriterion[]]>([
    ['Garcia - Lopez', [{ any_name: 'Garcia Lopez' }]],
    ['Marrowby, ! Q', [{ last_name: 'Marrowby', first_name: 'Q' }]],
    [
      'Marrowby * QT',
      [
        { last_name: 'Marrowby', first_name: 'Q' },
        { last_name: 'QT', first_name: 'Marrowby' },
        { last_name: 'QT', middle_name: 'Marrowby' },
      ],
    ],
    ['! AA', [{ last_name: 'AA' }]],
  ])('is left out: %j', (typed, criteria) => {
    expect(asks(typed)).toEqual(criteria);
  });

  it('is no name to find in full', () => {
    expect(matchOf('Garcia - Lopez', ['Garcia', '', 'Lopez'])).toBe('exact');
  });

  it('keeps a digit, which may be a slip for a letter', () => {
    expect(asks('Marrowby 3')).toEqual([{ any_name: 'Marrowby 3' }]);
  });
});

describe('titles, degrees, and suffixes', () => {
  /** What is searched, and what is left out of it. */
  const readingOf = (typed: string) => {
    const { leftOut, searched } = parseInvestigatorName(typed);
    return [searched, leftOut];
  };

  it.each<[typed: string, searched: string, leftOut: string[]]>([
    ['Dr. Quillon Marrowby', 'Quillon Marrowby', ['Dr.']],
    ['DR QUILLON MARROWBY', 'QUILLON MARROWBY', ['DR']],
    ['prof quillon marrowby', 'quillon marrowby', ['prof']],
    ['Dr.Quillon Marrowby', 'Quillon Marrowby', ['Dr.']],
    ['Professor Quillon Marrowby', 'Quillon Marrowby', ['Professor']],
    ['Mrs. Quillon Marrowby', 'Quillon Marrowby', ['Mrs.']],
    ['Prof. Dr. Quillon Marrowby', 'Quillon Marrowby', ['Prof.', 'Dr.']],
    ['Dr. Q. Marrowby', 'Q. Marrowby', ['Dr.']],
    ['Dr. Marrowby', 'Marrowby', ['Dr.']],
    ['Dr. Marrowby, Quillon', 'Marrowby, Quillon', ['Dr.']],
    ['Marrowby, Dr. Quillon', 'Marrowby, Quillon', ['Dr.']],
    ['Marrowby, Dr.', 'Marrowby', ['Dr.']],
    ['Quillon Marrowby, PhD', 'Quillon Marrowby', ['PhD']],
    ['Quillon Marrowby PhD', 'Quillon Marrowby', ['PhD']],
    ['QUILLON MARROWBY PHD', 'QUILLON MARROWBY', ['PHD']],
    ['quillon marrowby, phd', 'quillon marrowby', ['phd']],
    ['Quillon Marrowby, Ph.D.', 'Quillon Marrowby', ['Ph.D.']],
    ['Quillon Marrowby, Ph. D.', 'Quillon Marrowby', ['Ph. D.']],
    ['Quillon Marrowby Ph D', 'Quillon Marrowby', ['Ph D']],
    ['Quillon Marrowby (PhD)', 'Quillon Marrowby', ['(PhD)']],
    ['Quillon Marrowby, M. D.', 'Quillon Marrowby', ['M. D.']],
    ['Quillon Marrowby, D. Phil.', 'Quillon Marrowby', ['D. Phil.']],
    ['Quillon T. Marrowby, M.D., Ph.D.', 'Quillon T. Marrowby', ['M.D.', 'Ph.D.']],
    ['Quillon Marrowby M.D. Ph.D. MPH', 'Quillon Marrowby', ['M.D.', 'Ph.D.', 'MPH']],
    ['Quillon Marrowby, MD/PhD', 'Quillon Marrowby', ['MD/PhD']],
    ['Quillon Marrowby M.D./Ph.D.', 'Quillon Marrowby', ['M.D./Ph.D.']],
    ['Quillon Marrowby, MD-PhD', 'Quillon Marrowby', ['MD-PhD']],
    ['Quillon Marrowby, MD & PhD', 'Quillon Marrowby', ['MD', 'PhD']],
    ['Quillon Marrowby, MD / PhD', 'Quillon Marrowby', ['MD', 'PhD']],
    ['Marrowby, Quillon, PhD', 'Marrowby, Quillon', ['PhD']],
    ['Marrowby, Quillon PhD', 'Marrowby, Quillon', ['PhD']],
    ['Marrowby, PhD, Quillon', 'Marrowby, Quillon', ['PhD']],
    ['Marrowby PhD, Quillon', 'Marrowby, Quillon', ['PhD']],
    ['Marrowby, Quillon, Jr', 'Marrowby, Quillon', ['Jr']],
    ['Marrowby, Quillon Jr.', 'Marrowby, Quillon', ['Jr.']],
    ['Marrowby Jr, Quillon', 'Marrowby, Quillon', ['Jr']],
    ['Marrowby, Jr., Quillon', 'Marrowby, Quillon', ['Jr.']],
    ['Quillon Marrowby III', 'Quillon Marrowby', ['III']],
    ['Quillon Marrowby, 3rd', 'Quillon Marrowby', ['3rd']],
    ['Quillon Marrowby IV', 'Quillon Marrowby', ['IV']],
    ['QUILLON MARROWBY JR', 'QUILLON MARROWBY', ['JR']],
    ['García-Márquel, Zoë, Jr., Ph.D.', 'García-Márquel, Zoë', ['Jr.', 'Ph.D.']],
    ['Marrowby QT Jr', 'Marrowby QT', ['Jr']],
    ['Marrowby QT 3rd', 'Marrowby QT', ['3rd']],
    ['Marrowby QT, MD', 'Marrowby QT', ['MD']],
    ['Marrowby Q MD', 'Marrowby Q', ['MD']],
    ['Dr. Q. T. Marrowby Jr., MD, PhD', 'Q. T. Marrowby', ['Dr.', 'Jr.', 'MD', 'PhD']],
    [
      'Prof. Marrowby, Dr. Quillon, Jr, MD/PhD',
      'Marrowby, Quillon',
      ['Prof.', 'Dr.', 'Jr', 'MD/PhD'],
    ],
  ])('of %j', (typed, searched, leftOut) => {
    expect(readingOf(typed)).toEqual([searched, leftOut]);
  });

  it.each([
    ...[
      'PhD',
      'MD',
      'DO',
      'DVM',
      'VMD',
      'DDS',
      'DMD',
      'DSc',
      'ScD',
      'DrPH',
      'DPhil',
      'PharmD',
      'PsyD',
    ],
    ...['EdD', 'DNP', 'JD', 'MPH', 'MHS', 'MBA', 'MBBS', 'MBChB', 'MSc', 'MS', 'MA', 'RN'],
    ...['Jr', 'Sr', 'II', 'III', 'IV', '2nd', '3rd', '4th'],
  ])('at the end include %s, after a comma or without one', (credential) => {
    expect(readingOf(`Quillon Marrowby, ${credential}`)).toEqual([
      'Quillon Marrowby',
      [credential],
    ]);
    expect(readingOf(`Quillon Marrowby ${credential}`)).toEqual(['Quillon Marrowby', [credential]]);
    expect(readingOf(`Marrowby, Quillon, ${credential}.`)).toEqual([
      'Marrowby, Quillon',
      [`${credential}.`],
    ]);
  });

  it('leave a name that is read from the start again once its comma has nothing after it', () => {
    expect(asks('Quillon Marrowby, PhD')).toEqual([{ any_name: 'Quillon Marrowby' }]);
    expect(asks('Marrowby, Jr.')).toEqual([{ last_name: 'Marrowby' }]);
    expect(asks('Garcia Sastre, Adolfo, PhD')).toEqual(asks('Garcia Sastre, Adolfo'));
    expect(asks('Marrowby QT Jr')).toEqual(asks('Marrowby QT'));
    expect(asks('Dr. Q. T. Marrowby, MD')).toEqual(asks('Q. T. Marrowby'));
  });

  it.each<[string, NameCriterion[]]>([
    ['Lin Yi Ma', [{ any_name: 'Lin Yi Ma' }]],
    [
      'LIN YI MA',
      [
        { any_name: 'LIN YI MA' },
        { last_name: 'LIN YI', first_name: 'M', middle_name: 'A' },
        { last_name: 'LIN-YI', first_name: 'M', middle_name: 'A' },
      ],
    ],
    ['Yo-Yo Ma', [{ any_name: 'Yo-Yo Ma' }, { last_name: 'Yo Yo', first_name: 'Ma' }]],
    ['Ma, Lin', [{ last_name: 'Ma', first_name: 'Lin' }]],
    ['Ma', [{ last_name: 'Ma' }]],
    ['Thanh Do', [{ any_name: 'Thanh Do' }]],
    ['Thanh, Do', [{ last_name: 'Thanh', first_name: 'Do' }]],
    ['Do, Thanh', [{ last_name: 'Do', first_name: 'Thanh' }]],
    ['Dr, Wei', [{ last_name: 'Dr', first_name: 'Wei' }]],
    ['Md Rahman', [{ any_name: 'Md Rahman' }]],
    ['Rahman Md', [{ any_name: 'Rahman Md' }]],
    ['Smith, Robert V', [{ last_name: 'Smith', first_name: 'Robert', middle_name: 'V' }]],
    ['Smith, Ed D', [{ last_name: 'Smith', first_name: 'Ed', middle_name: 'D' }]],
    // Nothing but titles and degrees.
    ['PhD', [{ last_name: 'PhD' }]],
    ['Dr.', [{ last_name: 'Dr.' }]],
    ['MD', [{ last_name: 'MD' }]],
    ['Dr. PhD', [{ any_name: 'Dr. PhD' }]],
    ['MD, PhD', [{ last_name: 'MD', first_name: 'PhD' }]],
    // What would be left is a single letter, which fits almost anyone.
    ['Ms J', [{ any_name: 'Ms J' }]],
    ['J. PhD', [{ any_name: 'J PhD' }]],
  ])('are not in %j', (typed, criteria) => {
    expect(readingOf(typed)).toEqual([typed, []]);
    expect(asks(typed)).toEqual(criteria);
  });

  it.each<[typed: string, leftOut: string[], initials: string | null]>([
    // After a single name these are initials in capitals.
    ...['MD', 'MA', 'MS', 'DO', 'JD', 'RN', 'IV', 'JR', 'SR'].flatMap(
      (letters): [string, string[], string][] => [
        [`Smith ${letters}`, [], letters],
        [`Smith, ${letters}`, [], letters],
        [`SMITH ${letters}`, [], letters],
      ],
    ),
    ['Smith M.D.', [], 'M.D.'],
    ['Smith, M. D.', [], 'M. D.'],
    ['Smith, J. M. A.', [], 'J. M. A.'],
    ['MD Smith', [], 'MD'],
    ['M.S. Smith', [], 'M.S.'],
    ['D.R. Smith', [], 'D.R.'],
    ['Smith, MR', [], 'MR'],
    ['Ma YL', [], 'YL'],
    ['Do TV', [], 'TV'],
    ['Ma MD', [], 'MD'],
    ['Do, MD', [], 'MD'],
    ['SMITH, DO', [], 'DO'],
    ['Smith JR, MD', ['MD'], 'JR'],
    ['Smith MD, PhD', ['PhD'], 'MD'],
    ['DOUDNA JA, PhD', ['PhD'], 'JA'],
    ['Dr. MARROWBY QT', ['Dr.'], 'QT'],
    // They are what they look like in small letters, after more than a name, or in a run of their kind.
    ['Smith Jr', ['Jr'], null],
    ['Smith, Sr.', ['Sr.'], null],
    ['Smith II', ['II'], null],
    ['Smith PhD', ['PhD'], null],
    ['DR Smith', ['DR'], null],
    ['Jane Smith MD', ['MD'], null],
    ['Jane Smith, MD', ['MD'], null],
    ['Jane Smith MA', ['MA'], null],
    ['Jane Smith, Ma', ['Ma'], null],
    ['JANE SMITH, MA', ['MA'], null],
    ['Van Dyke MD', ['MD'], null],
    ['Smith RJ MD', ['MD'], 'RJ'],
    ['Smith, MD, PhD', ['MD', 'PhD'], null],
    ['WEISSLEDER, MD, PhD', ['MD', 'PhD'], null],
    ['Smith MD PhD', ['MD', 'PhD'], null],
    ['Dr. Smith, MD', ['Dr.', 'MD'], null],
    ['Dr. Ma', ['Dr.'], null],
    ['Dr. Do, MD', ['Dr.', 'MD'], null],
    ['Ma, PhD', ['PhD'], null],
    ['Lin Ma, MA', ['MA'], null],
  ])('are told from initials and names in %j', (typed, leftOut, initials) => {
    const name = parseInvestigatorName(typed);
    expect({ leftOut: name.leftOut, initials: name.initials?.text ?? null }).toEqual({
      leftOut,
      initials,
    });
  });
});

describe('invalid_name', () => {
  it.each(['', '   ', ',', ' , ', '.', '12345', '99000001, 12', '-', "'", '?!'])(
    'is raised for %j, which would match every award',
    (typed) => {
      let error: unknown;
      try {
        parseInvestigatorName(typed);
      } catch (thrown) {
        error = thrown;
      }
      expect(error).toBeInstanceOf(McpError);
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'invalid_name' },
      });
    },
  );

  it('leaves the recovery text to the tool, which names itself in it', () => {
    expect(() => parseInvestigatorName('?')).toThrow(
      expect.objectContaining({ data: { reason: 'invalid_name' } }),
    );
  });
});

describe('a name typed with a comma, or a last name alone', () => {
  it.each<[string, [Part, Part, Part]]>([
    ['Marrowby, Quillon', ['Quillon', '', 'Marrowby']],
    ['MARROWBY, QUILLON', ['Quillon', null, 'Marrowby']],
    // The middle name was not given, so it cannot count against the match.
    ['Marrowby, Quillon', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['Marrowby, Quillon T.', ['Quillon', 'T.', 'Marrowby']],
    ['Marrowby, Quillon T', ['Quillon', 'T', 'Marrowby']],
    ['Marrowby', ['Quillon', '', 'Marrowby']],
    [', Quillon', ['Quillon', '', 'Marrowby']],
    ['Márquel, Zoë', ['Zoe', '', 'Marquel']],
    ['Marquel, Zoe', ['Zoë', '', 'Márquel']],
    ['Marrowby, Quillon Reese', ['Quillon  Reese', '', 'Marrowby']],
    ["O'Marrow, Anne-Lise", ['ANNE-LISE', null, "O'MARROW"]],
  ])('is exact: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBe('exact');
  });

  it.each<[string, [Part, Part, Part]]>([
    ['Marrow, Quillon', ['Quillon', '', 'Marrowby']],
    ['Marrowby, Quill', ['Quillon', '', 'Marrowby']],
    ['Marrowby, Q.', ['Quillon', '', 'Marrowby']],
    ['Marrowby, Quillon T', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['rowb', [null, null, 'Marrowby']],
  ])('is partial: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBe('partial');
  });

  it.each<[string, [Part, Part, Part]]>([
    ['Marrowby, Quillon', ['Isaura', '', 'Marrowby']],
    ['Marrowby, Quillon', [null, null, 'Marrowby']],
    ['Marrowby, Quillon', ['Marrowby', '', 'Quillon']],
    ['Marrowby, Quillon T', ['Quillon', null, 'Marrowby']],
    ['Marrowby, Quillon T', ['Quillon', undefined, 'Marrowby']],
    ['Marrowby, Quillon T', ['Quillon', 'Reese', 'Marrowby']],
    ['Marrowby', ['Marrowby', '', 'Fennimuir']],
    ['Marrowby', [null, null, null]],
    ['Marrowby', [undefined, undefined, undefined]],
  ])('is no match: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBeNull();
  });
});

describe('several words without a comma', () => {
  it.each<[string, [Part, Part, Part]]>([
    ['Quillon Marrowby', ['Quillon', '', 'Marrowby']],
    ['quillon  marrowby', ['Quillon', null, 'Marrowby']],
    ['Marrowby Quillon', ['Quillon', '', 'Marrowby']],
    ['Quillon Marrowby', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['Quillon Thaddeus Marrowby', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['Quillon T. Marrowby', ['Quillon', 'T', 'Marrowby']],
    ['Marrowby Quillon Thaddeus', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['Zoë Márquel', ['Zoe', '', 'Marquel']],
    ['Quillon van der Marrow', ['Quillon', '', 'Van der  Marrow']],
  ])('are exact: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBe('exact');
  });

  it.each<[string, [Part, Part, Part]]>([
    ['Quill Marrowby', ['Quillon', '', 'Marrowby']],
    ['Quillon T Marrowby', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['Thaddeus Marrowby', ['Quillon', 'Thaddeus', 'Marrowby']],
  ])('are partial: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBe('partial');
  });

  it.each<[string, [Part, Part, Part]]>([
    ['Quillon Marrowby', ['Isaura', '', 'Marrowby']],
    ['Quillon Marrowby', [null, null, 'Marrowby']],
    ['Quillon T Marrowby', ['Quillon', '', 'Marrowby']],
    ['Quillon Marrowby', [null, null, null]],
  ])('are no match: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBeNull();
  });
});

describe('initials beside a last name', () => {
  it.each<[string, [Part, Part, Part]]>([
    ['Marrowby QT', ['QUILLON', 'T', 'MARROWBY']],
    ['Marrowby QT', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['QT Marrowby', ['Quillon', 'T.', 'Marrowby']],
    ['Marrowby, QT', ['Quillon', 'T.', 'Marrowby']],
    ['Marrowby, Q. T.', ['Quillon', 'T.', 'Marrowby']],
    // No middle name on file is no evidence against one.
    ['Marrowby QT', ['Quillon', '', 'Marrowby']],
    ['Marrowby QT', ['Quillon', null, 'Marrowby']],
    ['Marrowby, Q. T.', ['Quillon', undefined, 'Marrowby']],
    // The second one can stand for the second half of a first name.
    ['Marrowby QT', ['Quillon-Taye', 'Reese', 'Marrowby']],
    ['Marrowby QT', ['Q. Taye', '', 'Marrowby']],
    // Only the first two are compared.
    ['Marrowby QTR', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['Marrowby QTR', ['Quillon', 'Thaddeus X', 'Marrowby']],
    ['Márquel EA', ['Élise', 'Ada', 'Marquel']],
    ['Garcia Sastre AB', ['Adolfo', 'B', 'Garcia-Sastre']],
    ['Marrowby QT Jr', ['Quillon', 'T', 'Marrowby Jr.']],
    ['Marrowby QT', ['Quillon', 'T', 'MARROWBY, JR']],
    // Between the last name and the initials, a suffix is compared however NIH writes it.
    ['Marrowby III Q.T.', ['Quillon', 'Thaddeus', 'Marrowby III']],
    ['Marrowby 3rd Q.T.', ['Quillon', 'Thaddeus', 'Marrowby III']],
    ['Marrowby III QT', ['Quillon', '', 'Marrowby III']],
    ['Marrowby Jr. Q.T.', ['QUILLON', 'T.', 'MARROWBY JR']],
    ['Marrowby Jr. Q.T.', ['QUILLON', 'T.', 'MARROWBY, JR']],
    ['Marrowby Jr. Q.T.', ['QUILLON', 'T', 'MARROWBYJR']],
    ['Marrowby QT', ['Dr. Quillon', 'T', 'MARROWBY, M.D., MPH']],
    ['MARROWBY QT', ['Quillon', 'T', 'Marrowby']],
    ['qt marrowby', ['Quillon', 'T', 'Marrowby']],
  ])('fit in part: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBe('partial');
  });

  it.each<[string, [Part, Part, Part]]>([
    ['Marrowby QT', ['Quillon', 'Reese', 'Marrowby']],
    ['Marrowby QT', ['Isaura', 'T', 'Marrowby']],
    ['Marrowby QT', ['Jaquill', 'T', 'Marrowby']],
    ['Marrowby QT', [null, null, 'Marrowby']],
    ['Marrowby QT', ['Quillon', 'T', 'Marrowbyson']],
    ['Marrowby QT', ['Quillon', 'T', 'St. Marrowby']],
    // The letters stand inside these names, and neither person has the initials.
    ['Smith JA', ['James', 'Ray', 'Smith']],
    ['Smith JA', ['Mary', 'Jane', 'Smith']],
    ['Marrowby, Q. T.', ['Isaura', 'Quintet', 'Marrowby']],
    ['Marrowby QTR', ['Quillon', 'Reese', 'Marrowby']],
    ['Marrowby QT Jr', ['Quillon', 'Reese', 'Marrowby Jr.']],
    ['Marrowby III Q.T.', ['Quillon', 'Reese', 'Marrowby III']],
    ['Marrowby III Q.T.', ['Quillon', 'T', 'Marrowby Jr.']],
    ['Marrowby III Q.T.', ['Quillon', 'T', 'Marrowby']],
  ])('are not in: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBeNull();
  });

  it.each<[string, [Part, Part, Part], 'exact' | 'partial' | null]>([
    ['Bo LI', ['Bo', '', 'Li'], 'exact'],
    ['LI Bo', ['Bo', '', 'Li'], 'exact'],
    ['Li, BO', ['Bo', 'Xin', 'Li'], 'exact'],
    ['Li BO', ['Bo', '', 'Li'], 'exact'],
    ['Bo LI', ['Bo Xin', '', 'Li'], 'partial'],
    ['Bo LI', ['Lena', 'Iris', 'Bo'], 'partial'],
    ['Bo LI', ['Bo', '', 'Liang'], null],
    ['Bo LI', ['Lena', 'Ada', 'Bo'], null],
    ['Mary Ann LI', ['Mary', 'Ann', 'Li'], 'exact'],
    ['Mary Ann LI', ['Maryann', '', 'Li'], 'partial'],
    ['Cijiang HE', ['John', 'Cijiang', 'He'], 'partial'],
    ['HE Cijiang', ['John', 'Cijiang', 'He'], 'partial'],
    ['Cijiang HE', ['John', 'Cijiang', 'Heller'], null],
    ['James LEE', ['Darren', 'James', 'Lee'], 'partial'],
    ['James LEE', ['Nicholas', 'James', 'Leeper'], null],
    ['Marrowby QT', ['QT', '', 'Marrowby'], 'exact'],
    ['Marrowby, Q. T.', ['Q.', 'T.', 'Marrowby'], 'exact'],
  ])('can be a name as well: %j on %j', (typed, person, fit) => {
    expect(matchOf(typed, person)).toBe(fit);
  });

  it.each<[string, [Part, Part, Part], 'exact' | 'partial' | null]>([
    ['SMITH, JO', ['John', '', 'Smith'], 'partial'],
    ['SMITH, JO', ['Joseph', 'Ray', 'Smith'], 'partial'],
    ['SMITH, JO', ['James', 'Owen', 'Smith'], 'partial'],
    ['SMITH, JO', ['Jo', 'Ray', 'Smith'], 'exact'],
    ['SMITH, JO', ['James', 'Ray', 'Smith'], null],
    ['SMITH, JO', ['John', '', 'Goldsmith'], 'partial'],
    ['SMITH, JO', ['James', 'Owen', 'Goldsmith'], null],
    ['smith ja', ['Jane', '', 'Smith'], 'partial'],
    ['smith ja', ['Jill', 'Ada', 'Smith'], 'partial'],
    ['wang yu', ['Yu', '', 'Wang'], 'exact'],
  ])("are beside today's reading in one case: %j on %j", (typed, person, fit) => {
    expect(matchOf(typed, person)).toBe(fit);
  });
});

describe('a name with something left out', () => {
  it.each<[string, [Part, Part, Part], 'exact' | 'partial' | null]>([
    ['Quillon Marrowby, PhD', ['Quillon', 'T', 'Marrowby'], 'exact'],
    ['Dr. Marrowby', ['Quillon', 'T', 'Marrowby'], 'exact'],
    ['Quill Marrowby, PhD', ['Quillon', 'T', 'Marrowby'], 'partial'],
    ['Quillon Marrowby, PhD', ['Isaura', '', 'Marrowby'], null],
    ['PhD', ['Quillon', '', 'MARROWBY, PHD'], 'partial'],
    // A degree or a title on file is no part of the name either.
    ['Marrowby, Quillon', ['QUILLON', '', 'MARROWBY, MD, PhD'], 'exact'],
    ['Quillon Marrowby', ['DR. QUILLON', '', 'MARROWBY, PH.D.'], 'exact'],
    ['Do, Thanh', ['Thanh', '', 'Do'], 'exact'],
    ['Van Do, Thanh', ['Thanh', '', 'VAN DO'], 'exact'],
    // A suffix has to be on file for an exact match, in any of its spellings.
    ['Young Jr, Alford', ['Alford', 'A.', 'Young Jr.'], 'exact'],
    ['Young, Alford, Jr.', ['Alford', 'A.', 'YOUNG, JR'], 'exact'],
    ['Alford Young Jr', ['Alford', 'A.', 'YOUNGJR'], 'exact'],
    ['Young, Alford, 3rd', ['Alford', '', 'Young III'], 'exact'],
    ['Young, Alford, Jr', ['Alford', '', 'YOUNG, JR, MD'], 'exact'],
    ['Young Jr, Alford', ['Alford', '', 'Young'], 'partial'],
    ['Young Jr, Alford', ['Alford', '', 'Young III'], 'partial'],
    ['Young, Alford', ['Alford', 'A.', 'Young Jr.'], 'partial'],
    ['Young Jr', ['Alford', '', 'Young Jr.'], 'exact'],
    ['Young Jr', ['Alford', '', 'Young'], 'partial'],
    ['YOUNG JR', ['Alford', '', 'Young Jr.'], 'partial'],
  ])('fits %j on %j', (typed, person, fit) => {
    expect(matchOf(typed, person)).toBe(fit);
  });

  it('is compared under its suffix and without its titles and degrees', () => {
    const comparedOf = (typed: string) => parseInvestigatorName(typed).compared;
    expect(comparedOf('Dr. Young Jr, Alford, PhD')).toBe('Young Jr, Alford');
    expect(comparedOf('Quillon Marrowby, PhD')).toBe('Quillon Marrowby');
    expect(comparedOf(' young ,alford ')).toBe(' young ,alford ');
  });
});

describe('a hyphen and a space in a last name', () => {
  it.each<[string, [Part, Part, Part], 'exact' | 'partial' | null]>([
    ['Garcia Sastre, Adolfo', ['Adolfo', '', 'Garcia-Sastre'], 'exact'],
    ['García-Sastre, Adolfo', ['Adolfo', '', 'Garcia Sastre'], 'exact'],
    ['Adolfo Garcia Sastre', ['Adolfo', '', 'García-Sastre'], 'exact'],
    ['Adolfo Garcia-Sastre', ['Adolfo', 'B', 'Garcia Sastre'], 'exact'],
    ['Garcia Sastre', ['Adolfo', '', 'Garcia-Sastre'], 'partial'],
    ['Garcia Sastre, Adolfo', ['Adolfo', '', 'Garcia'], null],
    // The two halves of a hyphenated word stay together.
    ['Yo-Yo Ma', ['Yolanda', '', 'Mayo'], null],
  ])('are equal: %j on %j', (typed, person, fit) => {
    expect(matchOf(typed, person)).toBe(fit);
  });
});

describe('what a caller is told', () => {
  const noted = (typed: string, isCompared: boolean) =>
    nameNotes(parseInvestigatorName(typed), { isCompared }).join(' ');

  it.each([
    'Marrowby',
    'Marrowby Q',
    'Q. Marrowby',
    'Quillon T. Marrowby',
    'García-Sastre, Adolfo',
    'Garcia Sastre, Adolfo',
    'MARROWBY, QUILLON',
    'PhD',
  ])('is nothing about %j, which is read as it stands', (typed) => {
    expect(noted(typed, true)).toBe('');
    expect(noted(typed, false)).toBe('');
  });

  it.each([
    ['Quillon Marrowby, PhD', '"PhD" was left out, so the name searched was "Quillon Marrowby".'],
    [
      'Dr. Marrowby, Quillon, Jr., MD / PhD',
      '"Dr.", "Jr.", "MD", and "PhD" were left out, so the name searched was "Marrowby, Quillon".',
    ],
  ])('names what %j lost, in the words it was typed in', (typed, note) => {
    expect(noted(typed, true)).toBe(note);
    expect(noted(typed, false)).toBe(note);
  });

  it.each([
    {
      typed: 'Marrowby QT',
      read: '"QT" was read as a name and as initials.',
      fits: 'The initials fit people with the last name "Marrowby", a first name that starts with Q, and a middle name that starts with T or is not on file.',
      asked:
        'For the initials RePORTER was asked for the last name "Marrowby" and a first name with Q in it, but not for the T, which nihreporter_get_pi_portfolio checks.',
      advice: ' If it is only a name, write it as "Qt".',
    },
    {
      typed: 'Marrowby, Q. T.',
      read: '"Q. T." was read as initials.',
      fits: 'The initials fit people with the last name "Marrowby", a first name that starts with Q, and a middle name that starts with T or is not on file.',
      asked:
        'For the initials RePORTER was asked for the last name "Marrowby" and a first name with Q in it, but not for the T, which nihreporter_get_pi_portfolio checks.',
      advice: '',
    },
    {
      typed: 'marrowby qt',
      read: '"qt" was read as a name and as initials.',
      fits: 'The initials fit people with the last name "marrowby", a first name that starts with Q, and a middle name that starts with T.',
      asked:
        'For the initials RePORTER was asked for the last name "marrowby", a first name with Q in it, and a middle name with T in it.',
      advice:
        ' People with no middle name on file can be missed. Mixed case settles it: "Doudna JA" is initials, and "Li, Bo" is a name.',
    },
    {
      typed: 'MARROWBY, Q.T.',
      read: '"Q.T." was read as initials.',
      fits: 'The initials fit people with the last name "MARROWBY", a first name that starts with Q, and a middle name that starts with T.',
      asked:
        'For the initials RePORTER was asked for the last name "MARROWBY", a first name with Q in it, and a middle name with T in it.',
      advice:
        ' People with no middle name on file can be missed, unless the name is in mixed case, as in "Doudna JA".',
    },
  ])('says how the initials in "$typed" were read', ({ advice, asked, fits, read, typed }) => {
    expect(noted(typed, true)).toBe(`${read} ${fits}${advice}`);
    expect(noted(typed, false)).toBe(`${read} ${asked}${advice}`);
  });

  it('is what was left out first, then the initials in the rest', () => {
    expect(noted('Marrowby QT Jr', true)).toMatch(
      /^"Jr" was left out, so the name searched was "Marrowby QT"\. "QT" was read as/,
    );
  });
});

describe('any name', () => {
  const word = fc
    .string({
      unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzéüñç'),
      minLength: 2,
      maxLength: 9,
    })
    // Beside a name these stand for something else.
    .filter((text) => !/^(?:dr|mr|mrs|ms|prof|phd|md|ii|iii)$/.test(text) && text.length !== 3);
  const person = fc.record({ first: word, last: word });
  const gap = fc.constantFrom(' ', '  ', '\t');
  const bare = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();

  it('fits its own owner exactly, in either order, whatever the case, accents, and spaces', async () => {
    await fc.assert(
      fc.property(person, gap, ({ first, last }, between) => {
        const owner: [Part, Part, Part] = [bare(first), null, bare(last)];
        for (const typed of [
          `${last},${between}${first}`,
          `${first}${between}${last}`,
          `${last}${between}${first}`,
        ]) {
          expect(matchOf(typed, owner)).toBe('exact');
        }
      }),
    );
  });

  it('never becomes a criterion with an empty part, which NIH would answer with every award', async () => {
    await fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: 'binary' })), (typed) => {
        let criteria: NameCriterion[];
        try {
          criteria = asks(typed);
        } catch (error) {
          expect(error).toMatchObject({ data: { reason: 'invalid_name' } });
          expect(typed).not.toMatch(/\p{L}/u);
          return;
        }
        expect(criteria.length).toBeGreaterThan(0);
        for (const criterion of criteria) {
          const parts = Object.values(criterion);
          expect(parts.length).toBeGreaterThan(0);
          for (const part of parts) expect(part).toMatch(/[\p{L}\p{N}]/u);
        }
      }),
    );
  });

  it('in one case loses nobody whose name contains what was typed', async () => {
    const typedIn = fc.constantFrom('upper' as const, 'lower' as const);
    const holder = fc.record({
      before: fc.constantFrom('', 'An', 'Gold'),
      after: fc.constantFrom('', 'son'),
    });
    await fc.assert(
      fc.property(person, typedIn, holder, holder, ({ first, last }, letters, a, b) => {
        const owner: [Part, Part, Part] = [
          `${a.before}${first}${a.after}`,
          'Reese',
          `${b.before}${last}${b.after}`,
        ];
        for (const typed of [`${last}, ${first}`, `${first} ${last}`, `${last} ${first}`]) {
          const cased = letters === 'upper' ? typed.toUpperCase() : typed;
          expect(matchOf(cased, owner)).not.toBeNull();
        }
      }),
    );
  });
});

describe('a name of any length', () => {
  const repeat = (text: string) => text.repeat(Math.ceil(80_000 / text.length));

  it.each([
    ['titles', repeat('Dr. ')],
    ['titles before a name', `${repeat('Dr. ')}Marrowby`],
    ['degrees after a name', `Quillon Marrowby${repeat(' MD')}`],
    ['degrees between commas', `Quillon Marrowby${repeat(', M. D.')}`],
    ['names that are also degrees', `Lin Yi${repeat(' Ma')}`],
    ['single letters', repeat('Q. ')],
    ['letters and periods', repeat('Q.')],
    ['a letter and hyphens', `Marrowby Q${repeat('-')}`],
    ['words', `${repeat('Marrow ')}, Quillon`],
    ['hyphenated words', `${repeat('Marrow-')}Fenn, Quillon`],
    ['words, one of them short', `${repeat('Marrow ')}QT`],
    ['commas', `Marrowby${repeat(',')}`],
    ['spaces', `Marrowby${repeat(' ')}Quillon`],
    ['parentheses', `Marrowby ${repeat('(')}`],
    ['accents typed apart', `Marrowbe${repeat('\u0301\u0323')}, Quillon`],
  ])('is read in time that grows with it: %s', (_, typed) => {
    const cpuMs = cpuStopwatch();
    parseInvestigatorName(typed).match({
      first_name: 'Quillon',
      middle_name: 'T',
      last_name: 'Marrowby',
    });
    expect(cpuMs()).toBeLessThan(400);
  });
});

describe('a given name of several words', () => {
  it.each([
    {
      typed: 'Marrowby,  Quillon   Thaddeus',
      asked: [
        { last_name: 'Marrowby', first_name: 'Quillon Thaddeus' },
        { last_name: 'Marrowby', first_name: 'Quillon', middle_name: 'Thaddeus' },
      ],
    },
    {
      typed: 'Marrowby, Mary Ann Elise',
      asked: [
        { last_name: 'Marrowby', first_name: 'Mary Ann Elise' },
        { last_name: 'Marrowby', first_name: 'Mary Ann', middle_name: 'Elise' },
        { last_name: 'Marrowby', first_name: 'Mary', middle_name: 'Ann Elise' },
      ],
    },
    {
      typed: 'Marrowby, Quillon T',
      asked: [{ last_name: 'Marrowby', first_name: 'Quillon', middle_name: 'T' }],
    },
    { typed: 'Marrowby, Quillon', asked: [{ last_name: 'Marrowby', first_name: 'Quillon' }] },
  ])('is asked for with and without a middle name in "$typed"', ({ asked, typed }) => {
    expect(parseInvestigatorName(typed).criteria).toEqual(asked);
  });

  it.each([
    { first: 'Quillon', middle: 'Thaddeus', fit: 'exact' },
    { first: 'Quillon Thaddeus', middle: null, fit: 'exact' },
    { first: 'Quillon', middle: 'Thaddeus Orin', fit: 'partial' },
    { first: 'Quillon', middle: 'Reese', fit: null },
    { first: 'Quillon', middle: null, fit: null },
    { first: 'Thaddeus', middle: 'Quillon', fit: null },
  ])('is compared with "$first" and "$middle" together', ({ first, fit, middle }) => {
    expect(
      parseInvestigatorName('Marrowby, Quillon Thaddeus').match({
        first_name: first,
        middle_name: middle,
        last_name: 'Marrowby',
      }),
    ).toBe(fit);
  });
});

describe('a given name that starts with an initial', () => {
  it('is asked for with the period it can have on file, and without', () => {
    expect(parseInvestigatorName('Marrowby, Q. Thaddeus').criteria).toEqual([
      { last_name: 'Marrowby', first_name: 'Q Thaddeus' },
      { last_name: 'Marrowby', first_name: 'Q. Thaddeus' },
      { last_name: 'Marrowby', first_name: 'Q', middle_name: 'Thaddeus' },
    ]);
  });

  it.each([
    { first: 'Q. Thaddeus', middle: null, fit: 'exact' },
    { first: 'Q', middle: 'Thaddeus', fit: 'exact' },
    { first: 'Q. Thaddeus', middle: 'Orin', fit: 'exact' },
    { first: 'Q. Thaddeus Orin', middle: null, fit: 'partial' },
    { first: 'Quillon', middle: 'Thaddeus', fit: null },
    { first: 'X. Thaddeus', middle: null, fit: null },
  ])('is compared with "$first" and "$middle"', ({ first, fit, middle }) => {
    expect(
      parseInvestigatorName('Marrowby, Q. Thaddeus').match({
        first_name: first,
        middle_name: middle,
        last_name: 'Marrowby',
      }),
    ).toBe(fit);
  });
});

describe('a last name spelled like a degree or a suffix', () => {
  it.each([
    { typed: 'Quillon Mba', searched: 'Quillon Mba' },
    { typed: 'Quillon Ii', searched: 'Quillon Ii' },
    { typed: 'Quillon Edd', searched: 'Quillon Edd' },
    { typed: 'Dr. Quillon Mba', searched: 'Quillon Mba' },
    { typed: 'Quillon Mba, PhD', searched: 'Quillon Mba' },
    { typed: 'Quillon T. Mba', searched: 'Quillon T Mba' },
    { typed: 'Q. T. Mba', searched: 'Q T Mba' },
  ])('stays after a single name in small letters: "$typed"', ({ searched, typed }) => {
    expect(parseInvestigatorName(typed).criteria).toContainEqual({ any_name: searched });
  });

  it.each([
    { typed: 'Quillon MBA', leftOut: ['MBA'] },
    { typed: 'Quillon II', leftOut: ['II'] },
    { typed: 'Quillon Marrowby Mba', leftOut: ['Mba'] },
    { typed: 'Quillon T. Marrowby Mba', leftOut: ['Mba'] },
    { typed: 'Quillon T. MBA', leftOut: ['MBA'] },
    { typed: 'Marrowby QT Mba', leftOut: ['Mba'] },
    { typed: 'Marrowby, Mba', leftOut: ['Mba'] },
    { typed: 'Marrowby Jr', leftOut: ['Jr'] },
    { typed: 'Marrowby Phd', leftOut: ['Phd'] },
  ])('is left out anywhere else: "$typed"', ({ leftOut, typed }) => {
    expect(parseInvestigatorName(typed).leftOut).toEqual(leftOut);
  });
});
