/**
 * @fileoverview The ways a caller can name an award, and what must not be guessed at: the source matches
 * prefixes, so a damaged grant number would find other people's grants.
 * @module tests/mcp-server/tools/project-id.test
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type ProjectId, parseProjectId } from '@/mcp-server/tools/project-id.js';

const grant = (projectNum: string | null): ProjectId => ({
  kind: 'grant',
  core: 'R01CA900001',
  icCode: 'CA',
  projectNum,
  serial: '900001',
});

describe('a grant number', () => {
  it.each([
    ['R01CA900001', null],
    ['r01ca900001', null],
    ['  R01CA900001\n', null],
    ['R01 CA 900001', null],
    ['R01-CA-900001', null],
    ['R01-CA900001', null],
    // A type digit alone names no year.
    ['5R01CA900001', null],
    ['5 R01 CA 900001', null],
    ['5R01CA900001-03', '5R01CA900001-03'],
    ['5r01ca900001-03', '5R01CA900001-03'],
    ['5 R01 CA900001-3', '5R01CA900001-03'],
    ['5-R01-CA-900001-03', '5R01CA900001-03'],
    ['5R01CA900001 - 03', '5R01CA900001-03'],
    ['R01CA900001-03', 'R01CA900001-03'],
    ['3R01CA900001-03S1', '3R01CA900001-03S1'],
    ['2R01CA900001-06A1', '2R01CA900001-06A1'],
    ['3R01CA900001-06A1S2', '3R01CA900001-06A1S2'],
    ['4N R01 CA900001-05', '4NR01CA900001-05'],
    ['4CR01CA900001-05', '4CR01CA900001-05'],
    // As a PDF or a word processor sets them.
    ['5R01CA900001–03', '5R01CA900001-03'],
    ['5R01CA900001‑03', '5R01CA900001-03'],
  ])('reads %j', (input, projectNum) => {
    expect(parseProjectId(input)).toEqual(grant(projectNum));
  });

  it('has its institute code and serial number read from the core number', () => {
    expect(parseProjectId('1UG3HL900234-01')).toEqual({
      kind: 'grant',
      core: 'UG3HL900234',
      icCode: 'HL',
      projectNum: '1UG3HL900234-01',
      serial: '900234',
    });
  });

  it.each([
    ['a digit missing', 'R01CA90000'],
    ['a digit missing before the year', '5R01CA90000-03'],
    ['one digit of six', 'R01CA9'],
    ['a digit too many', 'R01CA9000010'],
    ['a digit too many before the year', '5R01CA9000010-03'],
    ['a letter in the serial number', 'R01CA90O001'],
    ['a dash and no year', 'R01CA900001-'],
    ['words after it', 'R01CA900001 (renewed)'],
    ['a second number after it', 'R01CA900001, R01CA900002'],
    ['a wildcard', 'R01CA90000*'],
  ])('is refused with %s', (_name, input) => {
    expect(parseProjectId(input)).toBeNull();
  });
});

describe('an application id', () => {
  it.each([
    ['10000001', 10_000_001],
    [' 7000001 ', 7_000_001],
    ['https://reporter.nih.gov/project-details/10000001', 10_000_001],
    ['http://reporter.nih.gov/project-details/10000001', 10_000_001],
    ['reporter.nih.gov/project-details/10000001', 10_000_001],
    ['HTTPS://REPORTER.NIH.GOV/PROJECT-DETAILS/10000001', 10_000_001],
  ])('is read from %j', (input, applId) => {
    expect(parseProjectId(input)).toEqual({ kind: 'appl_id', applId });
  });

  // The address of a project opened from a list of results, and of one of its tabs. Papers cite both.
  it.each([
    'https://reporter.nih.gov/search/Fake-Search_Id0/project-details/10000001',
    'https://reporter.nih.gov/project-details/10000001#description',
    'https://reporter.nih.gov/search/Fake-Search_Id0/project-details/10000001#description',
  ])('is read from the project page %j', (input) => {
    expect(parseProjectId(input)).toEqual({ kind: 'appl_id', applId: 10_000_001 });
  });

  it.each([
    'https://reporter.nih.gov/search/Fake-Search_Id0/projects',
    'https://reporter.nih.gov/project-details/',
    'https://grants.example.gov/award/R01CA900001',
    'reporter.nih.gov/search/Fake-Search_Id0/projects',
    'www.example.gov/page2',
    'example.gov:8080',
    'example2.gov?id=3',
  ])('is not read from %j, the address of some other page', (input) => {
    expect(parseProjectId(input)).toBeNull();
  });

  it.each(['0', '000', '10000001000', '99999999999999999999'])(
    'is not %j, a number no award can have',
    (input) => {
      expect(parseProjectId(input)).toBeNull();
    },
  );
});

describe('a contract number', () => {
  it.each([
    ['HHSP233209900059I', 'HHSP233209900059I'],
    ['75N99900D00001-P00005-759990000001-3', '75N99900D00001-P00005-759990000001-3'],
    ['75n99900d00001-0-1', '75N99900D00001-0-1'],
    ['75N999.00D1', '75N999.00D1'],
    // Some are on file with a space in them, so spaces never count.
    ['HHSP233209900059I/ HHSP23399010T', 'HHSP233209900059I/HHSP23399010T'],
  ])('is kept whole, spaces aside: %j', (input, projectNum) => {
    expect(parseProjectId(input)).toEqual({ kind: 'other', projectNum });
  });
});

describe('anything else', () => {
  it.each(['', '   ', '\n\t', '-', '---', '?', 'cancer', 'null', '*', '\u0000'])(
    'is refused: %j',
    (input) => {
      expect(parseProjectId(input)).toBeNull();
    },
  );

  it('takes no longer to read when it is very long', () => {
    // Either answer is fine. A pattern that backtracks would hang here.
    for (const input of ['1'.repeat(100_000), `5${'-'.repeat(100_000)}`, 'R01CA'.repeat(20_000)]) {
      expect(parseProjectId(input)?.kind).not.toBe('grant');
    }
  });
});

describe('any grant number', () => {
  const letters = (length: number) =>
    fc.string({ unit: fc.constantFrom(...'ABCDGHKLMNPRTU'), minLength: length, maxLength: length });
  const digits = (length: number) =>
    fc.string({ unit: fc.constantFrom(...'0123456789'), minLength: length, maxLength: length });
  const parts = fc.record({
    activity: fc.tuple(letters(1), digits(2)).map((pair) => pair.join('')),
    ic: letters(2),
    serial: digits(6),
    suffix: fc.constantFrom('', 'S1', 'A1', 'A1S2'),
    type: fc.constantFrom('1', '2', '3', '4N', '5', '7'),
    year: digits(2),
  });

  it('reads the same however it is typed', () => {
    const separator = fc.constantFrom('', ' ', '-', ' - ');
    fc.assert(
      fc.property(parts, separator, fc.boolean(), (part, between, isLower) => {
        const { activity, ic, serial, suffix, type, year } = part;
        const typed = `${[type, activity, ic, serial].join(between)}-${year}${suffix}`;
        expect(parseProjectId(isLower ? typed.toLowerCase() : typed)).toEqual({
          kind: 'grant',
          core: `${activity}${ic}${serial}`,
          icCode: ic,
          projectNum: `${type}${activity}${ic}${serial}-${year}${suffix}`,
          serial,
        });
      }),
    );
  });

  it('is never read as another one when digits are lost or added', () => {
    fc.assert(
      fc.property(parts, fc.integer({ min: 1, max: 5 }), digits(1), (part, kept, added) => {
        const { activity, ic, serial } = part;
        expect(parseProjectId(`${activity}${ic}${serial.slice(0, kept)}`)).toBeNull();
        expect(parseProjectId(`${activity}${ic}${serial}${added}`)).toBeNull();
      }),
    );
  });
});

describe('any text', () => {
  it('gives an answer that reads back as itself, or none', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: 'binary' })), (input) => {
        const parsed = parseProjectId(input);
        if (parsed === null) return;
        const written = parsed.kind === 'appl_id' ? String(parsed.applId) : parsed.projectNum;
        expect(parseProjectId(written ?? (parsed.kind === 'grant' ? parsed.core : ''))).toEqual(
          parsed,
        );
      }),
    );
  });
});
