/**
 * @fileoverview The ways a caller can name an award, as RePORTER writes it and as papers do, and what must not be
 * guessed at: the source matches prefixes, so a damaged grant number would find other people's grants.
 * @module tests/mcp-server/tools/project-id.test
 */

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ACTIVITY_CODES } from '@/data/activity-codes.js';
import {
  contractBaseOf,
  type ProjectId,
  parseProjectId,
  zeroFilledContractCore,
} from '@/mcp-server/tools/project-id.js';
import { cpuStopwatch } from '../../helpers/cpu.js';

const grant = (projectNum: string | null, type: string | null = null): ProjectId => ({
  kind: 'grant',
  core: 'R01CA900001',
  icCode: 'CA',
  projectNum,
  serial: '900001',
  type,
});

describe('a grant number', () => {
  it.each<[input: string, projectNum: string | null, type?: string]>([
    ['R01CA900001', null],
    ['r01ca900001', null],
    ['  R01CA900001\n', null],
    ['R01 CA 900001', null],
    ['R01-CA-900001', null],
    ['R01-CA900001', null],
    // A type digit alone names no year.
    ['5R01CA900001', null, '5'],
    ['5 R01 CA 900001', null, '5'],
    ['5R01CA900001-03', '5R01CA900001-03', '5'],
    ['5r01ca900001-03', '5R01CA900001-03', '5'],
    ['5 R01 CA900001-3', '5R01CA900001-03', '5'],
    ['5-R01-CA-900001-03', '5R01CA900001-03', '5'],
    ['5R01CA900001 - 03', '5R01CA900001-03', '5'],
    ['R01CA900001-03', 'R01CA900001-03'],
    ['3R01CA900001-03S1', '3R01CA900001-03S1', '3'],
    ['2R01CA900001-06A1', '2R01CA900001-06A1', '2'],
    ['3R01CA900001-06A1S2', '3R01CA900001-06A1S2', '3'],
    ['4N R01 CA900001-05', '4NR01CA900001-05', '4N'],
    ['4CR01CA900001-05', '4CR01CA900001-05', '4C'],
    // As a PDF or a word processor sets them.
    ['5R01CA900001–03', '5R01CA900001-03', '5'],
    ['5R01CA900001 — 03', '5R01CA900001-03', '5'],
    ['5R01CA900001—03', '5R01CA900001-03', '5'],
    ['5R01CA900001‑03', '5R01CA900001-03', '5'],
  ])('reads %j', (input, projectNum, type) => {
    expect(parseProjectId(input)).toEqual(grant(projectNum, type));
  });

  it('has its institute code and serial number read from the core number', () => {
    expect(parseProjectId('1UG3HL900234-01')).toEqual({
      kind: 'grant',
      core: 'UG3HL900234',
      icCode: 'HL',
      projectNum: '1UG3HL900234-01',
      serial: '900234',
      type: '1',
    });
  });

  it.each([
    ['three digits of six', 'R01CA900'],
    ['three digits before the year', '5R01CA900-03'],
    ['one digit of six', 'R01CA9'],
    ['a digit too many', 'R01CA9000010'],
    ['a digit too many before the year', '5R01CA9000010-03'],
    ['a letter in the serial number', 'R01CA90A001'],
    ['a letter in the serial number that looks like a one', 'R01CA90I001'],
    ['a dash and no year', 'R01CA900001-'],
    ['a dash and no year, and a funder', 'NIH R01CA900001-'],
    ['words after it', 'R01CA900001 (renewed)'],
    ['words after a funder', 'R01CA900001 (NIH, renewed)'],
    ['a second number after it', 'R01CA900001, R01CA900002'],
    ['a second number after its year', 'R01CA900001-03 R01CA900002'],
    ['a second number after a slash', 'R01CA900001/R01CA900002'],
    ['a second number after "and"', 'R01CA900001-03 and R01CA900002'],
    ['a second serial number after a hyphen', 'R01CA900001-900002'],
    ['a second serial number of five digits after a hyphen', 'R01CA900001-90002'],
    ['more digits after its hyphen than a year and a subproject have', '5R01CA900001-1234567'],
    ['a dash, no year, and words', 'R01CA900001- renewed'],
    ['another year after a hyphen', 'R01CA900001-03-05'],
    ['another year after its own', 'R01CA900001-03 and -04'],
    ['a wildcard for its year', 'R01CA900001-0*'],
    ['a second serial number', 'R01CA900001/900002'],
    ['a second number after a funder', 'NIH R01CA900001, NCI R01CA900002'],
    ['a wildcard', 'R01CA90000*'],
    ['a digit too many after a funder', 'NIH grant R01CA9000010'],
    ['a digit too many between slashes', 'R01/CA/9000010'],
    ['a first code that is no activity code', 'ABC/R01CA900001'],
    ['a second code that is no activity code', 'R01/ABCCA900001'],
    ['a word where its activity code would be', '5 grant 900001'],
    ['a funder where its activity code would be', '5 NIH CA 900001'],
  ])('is refused with %s', (_name, input) => {
    expect(parseProjectId(input)).toBeNull();
  });
});

/** What a number is read as, short enough to table: its kind, the whole number, and the award-year asked for. */
function readingOf(input: string): string | null {
  const id = parseProjectId(input);
  switch (id?.kind) {
    case 'appl_id':
      return `appl_id ${id.applId}`;
    case 'grant':
      return `grant ${id.core}${id.projectNum ? ` ${id.projectNum}` : ''}`;
    case 'short':
      return `short ${id.number}${id.projectNum ? ` ${id.projectNum}` : ''}`;
    case 'contract':
      return `contract ${id.base}${id.zeroFilledCore ? ` (${id.zeroFilledCore})` : ''}`;
    case 'other':
      return `other ${id.projectNum}`;
    default:
      return null;
  }
}

/** The number `id` stands for, written out whole. */
function writtenAs(id: ProjectId): string {
  switch (id.kind) {
    case 'appl_id':
      return String(id.applId);
    case 'grant':
      return id.projectNum ?? id.core;
    case 'short':
      return id.projectNum ?? id.number;
    case 'contract':
      return id.base;
    case 'other':
      return id.projectNum;
  }
}

const FILLED = (typed: string, serial: string) =>
  `The serial number ${typed} was filled to six digits, as ${serial}. If it had lost a digit, the grant meant is another one.`;

describe('a grant number as papers write it', () => {
  it.each([
    // Without the activity code.
    ['CA900001', 'short CA900001'],
    ['ca-900001', 'short CA900001'],
    ['CA 900001', 'short CA900001'],
    ['CA/900001', 'short CA900001'],
    ['CA900001-03', 'short CA900001 CA900001-03'],
    ['CA900001-3', 'short CA900001 CA900001-03'],
    ['CA16042-49S1', 'short CA016042 CA016042-49S1'],
    ['CA-16042-05A1', 'short CA016042 CA016042-05A1'],
    // An institute code no table lists, which old papers use.
    ['NH 35599', 'short NH035599'],
    // Without the leading zeros.
    ['P30 CA16042', 'grant P30CA016042'],
    ['5P30CA16042-40', 'grant P30CA016042 5P30CA016042-40'],
    ['R01HG2898', 'grant R01HG002898'],
    ['CA2898', 'short CA002898'],
    // With who paid for it, and what it is.
    ['NIH R01CA900001', 'grant R01CA900001'],
    ['NIH CA900001', 'short CA900001'],
    ['NCI-CA900001', 'short CA900001'],
    ['NIH/NCI grant no. R01CA900001', 'grant R01CA900001'],
    ['NIH (NCI) grant number: 5R01 CA900001-03', 'grant R01CA900001 5R01CA900001-03'],
    ['USPHS grant CA-16042', 'short CA016042'],
    ['PHS HL900001', 'short HL900001'],
    ['HHS award R01HS900001', 'grant R01HS900001'],
    ['CDC U01 CE900001', 'grant U01CE900001'],
    ['Grant Nos. R01CA900001', 'grant R01CA900001'],
    ['Award #R01CA900001', 'grant R01CA900001'],
    ['No. CA900001', 'short CA900001'],
    ['(P30 CA16042)', 'grant P30CA016042'],
    ['[R01CA900001]', 'grant R01CA900001'],
    ['grant (T32-AI900001)', 'grant T32AI900001'],
    ['R01CA900001 (NCI)', 'grant R01CA900001'],
    ['R01CA900001-03 NIH', 'grant R01CA900001 R01CA900001-03'],
    // Funders whose names begin alike, or run into the number once the spaces are gone.
    ['NIA AG900001', 'short AG900001'],
    ['NIA AA900001', 'short AA900001'],
    ['NIAAA AA900001', 'short AA900001'],
    ['NIAID AI900001', 'short AI900001'],
    ['NIH D43 TW900001', 'grant D43TW900001'],
    ['NIMHD MD900001', 'short MD900001'],
    ['NIMH MH900001', 'short MH900001'],
    ['no S10OD900001', 'grant S10OD900001'],
    ['no. 1 R01 CA900001', 'grant R01CA900001'],
    // As PubMed ends it, and at the end of a sentence.
    ['R01 CA900001/CA/NCI NIH HHS/United States', 'grant R01CA900001'],
    ['R01 CA900001-03/CA/NCI NIH HHS/United States', 'grant R01CA900001 R01CA900001-03'],
    ['CA16042/CA/NCI NIH HHS/United States', 'short CA016042'],
    ['P30 GM900001/GM/NIGMS NIH HHS', 'grant P30GM900001'],
    ['CA16042/CA/NCI', 'short CA016042'],
    ['I01 BX900001/BX/BLRD VA/United States', 'grant I01BX900001'],
    ['Z01 BC900001-08/ImNIH/Intramural NIH HHS/United States', 'grant Z01BC900001 Z01BC900001-08'],
    ['R01CA900001.', 'grant R01CA900001'],
    ['R01CA900001,', 'grant R01CA900001'],
    ['CA900001-03;', 'short CA900001 CA900001-03'],
    ['(NIH CA900001).', 'short CA900001'],
    // With letters for digits.
    ['RO1CA900001', 'grant R01CA900001'],
    ['ROI CA900001', 'grant R01CA900001'],
    ['R0lCA900001', 'grant R01CA900001'],
    ['UO1-AI-35039', 'grant U01AI035039'],
    ['T32 GMO7759', 'grant T32GM007759'],
    ['GMO7759', 'short GM007759'],
    ['P51ODO11104', 'grant P51OD011104'],
    ['R01CA90O001', 'grant R01CA900001'],
    // With slashes between the parts.
    ['5/R01/CA900001', 'grant R01CA900001'],
    ['5/R01/CA/900001/03', 'grant R01CA900001 5R01CA900001-03'],
    ['R01 CA60999/01A1', 'grant R01CA060999 R01CA060999-01A1'],
    // With two activity codes, which leaves open which of the two is meant.
    ['K99/R00CA900001', 'short CA900001'],
    ['K99/R00 CA900001-02', 'short CA900001 CA900001-02'],
    ['UG3/UH3AI900001', 'short AI900001'],
    ['1K99-R00CA900001-01', 'short CA900001 CA900001-01'],
  ])('reads %j as %j', (input, reading) => {
    expect(readingOf(input)).toBe(reading);
  });

  it('gives a short number its parts, for the lookup', () => {
    expect(parseProjectId('CA900001-03')).toEqual({
      kind: 'short',
      number: 'CA900001',
      icCode: 'CA',
      projectNum: 'CA900001-03',
      serial: '900001',
      type: null,
    });
  });

  it.each<[input: string, reading: string, note: string | undefined]>([
    ['R01CA900001', 'grant R01CA900001', undefined],
    ['NIH grant no. (R01-CA-900001).', 'grant R01CA900001', undefined],
    ['K99/R00CA900001', 'short CA900001', undefined],
    ['P30 CA16042', 'grant P30CA016042', FILLED('16042', '016042')],
    ['CA2898', 'short CA002898', FILLED('2898', '002898')],
    ['RO1CA900001', 'grant R01CA900001', 'The activity code RO1 was read as R01.'],
    ['ZO1CA900001', 'grant Z01CA900001', 'The activity code ZO1 was read as Z01.'],
    ['R01CA90O001', 'grant R01CA900001', 'The serial number 90O001 was read as 900001.'],
    [
      'T32 GMO7759',
      'grant T32GM007759',
      `The serial number O7759 was read as 07759. ${FILLED('07759', '007759')}`,
    ],
    [
      'NIH RO1 CA-16042-05A1',
      'grant R01CA016042 R01CA016042-05A1',
      `The activity code RO1 was read as R01. ${FILLED('16042', '016042')}`,
    ],
    // The codes themselves are dropped here, so nothing is said about them.
    ['K99/ROOCA900001', 'short CA900001', undefined],
  ])('says of %j what was corrected or filled in', (input, reading, note) => {
    expect(readingOf(input)).toBe(reading);
    const id = parseProjectId(input);
    expect(id !== null && 'note' in id ? id.note : undefined).toBe(note);
  });

  // Nothing says that these are grants, and a lookup compares the whole number, so it can't find another award.
  it.each([
    ['CA9000010', 'CA9000010'],
    ['NS00464240', 'NS00464240'],
    ['CA900001-', 'CA900001-'],
    ['CA900001, CA900002', 'CA900001,CA900002'],
    ['CA900001 (renewed)', 'CA900001(RENEWED)'],
    ['CA24063 O.N.', 'CA24063O.N.'],
    ['NH90001a', 'NH90001A'],
    ['CA900001-03 and R01CA900002', 'CA900001-03ANDR01CA900002'],
    // Numbers of other funders.
    ['FA9550-13-1-0068', 'FA9550-13-1-0068'],
    ['DP180103974', 'DP180103974'],
    ['GR-4310/11-1', 'GR-4310/11-1'],
  ])('keeps %j, which has no activity code and is no short number, whole', (input, projectNum) => {
    expect(parseProjectId(input)).toEqual({ kind: 'other', projectNum });
  });
});

describe('a grant number with words behind it', () => {
  // The year ends the number, so nothing after it can be a part of it.
  it.each([
    ['1R01CA900001-01A1 to TL', 'grant R01CA900001 1R01CA900001-01A1'],
    ['5R01CA900001-03 REVISED', 'grant R01CA900001 5R01CA900001-03'],
    ['5R01CA900001-03REVISED', 'grant R01CA900001 5R01CA900001-03'],
    ['5R01CA900001-03no. of patients', 'grant R01CA900001 5R01CA900001-03'],
    ['CA900001-03no.', 'short CA900001 CA900001-03'],
    ['R01CA900001-03 (renewed)', 'grant R01CA900001 R01CA900001-03'],
    ['R01CA900001-03, renewed', 'grant R01CA900001 R01CA900001-03'],
    ['R01CA900001-03 - renewed', 'grant R01CA900001 R01CA900001-03'],
    ['3R01CA900001-03S1 supplement', 'grant R01CA900001 3R01CA900001-03S1'],
    ['3R01CA900001-03S1 COVID-19 supplement', 'grant R01CA900001 3R01CA900001-03S1'],
    ['3 R01 CA 900 001-03 S1 supplement', 'grant R01CA900001 3R01CA900001-03S1'],
    ['3R01CA900001-03 supplement', 'grant R01CA900001 3R01CA900001-03'],
    ['5R01CA900001-3 to T.L.', 'grant R01CA900001 5R01CA900001-03'],
    ['NIH grant no. 5R01CA900001-03 to T.L.', 'grant R01CA900001 5R01CA900001-03'],
    ['5R01CA900001-03 (NCI) to T.L.', 'grant R01CA900001 5R01CA900001-03'],
    ['CA900001-03 to T.L.', 'short CA900001 CA900001-03'],
    ['K99/R00CA900001-02 to T.L.', 'short CA900001 CA900001-02'],
    ['RO1 CA16042-05A1 to T.L.', 'grant R01CA016042 R01CA016042-05A1'],
    ['N01HC900049-013 to T.L.', 'grant N01HC900049 N01HC900049-013'],
    // Digits in the words that are no award's number.
    ['5R01CA900001-03 year 3', 'grant R01CA900001 5R01CA900001-03'],
    ['5R01CA900001-3 2019', 'grant R01CA900001 5R01CA900001-03'],
    // A space inside the year or the suffix.
    ['5R01CA900001-0 3', 'grant R01CA900001 5R01CA900001-03'],
    ['5R01CA900001-0 3 REVISED', 'grant R01CA900001 5R01CA900001-03'],
    ['5F31MH900001-0 2X1', 'grant F31MH900001 5F31MH900001-02X1'],
    ['6U54CK900001-0 4M001', 'grant U54CK900001 6U54CK900001-04M001'],
    ['3R01CA900001-03 S 1 to TL', 'grant R01CA900001 3R01CA900001-03S1'],
    ['5R01CA900001-03 FY2019', 'grant R01CA900001 5R01CA900001-03'],
    ['5R01CA900001-03 (2019-2024)', 'grant R01CA900001 5R01CA900001-03'],
    ['5R01CA900001-03 (2019-20)', 'grant R01CA900001 5R01CA900001-03'],
    ['5R01CA900001-03 March 3 2019', 'grant R01CA900001 5R01CA900001-03'],
    ['5P30CA900001-40 5001', 'grant P30CA900001 5P30CA900001-40'],
    ['5P30CA900001-40 project 5001', 'grant P30CA900001 5P30CA900001-40'],
    // More digits than a year has: as typed, and no award has that number.
    ['R01CA900001-103', 'grant R01CA900001 R01CA900001-103'],
    ['R01CA900001-2019', 'grant R01CA900001 R01CA900001-2019'],
    ['2T32CA900001-123A', 'grant T32CA900001 2T32CA900001-123A'],
    ['5P30CA900001-400012', 'grant P30CA900001 5P30CA900001-400012'],
    ['3P30CA900001-40S10012', 'grant P30CA900001 3P30CA900001-40S10012'],
    // Letters that belong to the number, and letters that don't.
    ['2R01CA900001-02A to T.L.', 'grant R01CA900001 2R01CA900001-02A'],
    ['5R01CA900001-03 T.L.', 'grant R01CA900001 5R01CA900001-03'],
    ['5R01CA900001-03 R01', 'grant R01CA900001 5R01CA900001-03'],
    ['3R01CA900001-03X1', 'grant R01CA900001 3R01CA900001-03X1'],
    ['3R01CA900001-05S2A1X1R1', 'grant R01CA900001 3R01CA900001-05S2A1X1R1'],
    // CDC numbers the changes to a cooperative agreement in three digits.
    ['6U54CK900001-04M001', 'grant U54CK900001 6U54CK900001-04M001'],
    ['6u54 ck900001-04m001', 'grant U54CK900001 6U54CK900001-04M001'],
    ['6U54CK900001-04M001 to T.L.', 'grant U54CK900001 6U54CK900001-04M001'],
    ['6 U54 CK900001-04 M001', 'grant U54CK900001 6U54CK900001-04M001'],
    ['3U24CA900001-01SA', 'grant U24CA900001 3U24CA900001-01SA'],
  ])('reads %j as %j', (input, reading) => {
    expect(readingOf(input)).toBe(reading);
  });

  // Without a year they have to say whose grant it is, as acknowledgments do.
  it.each([
    ['R01CA900001 to T.L.', 'grant R01CA900001'],
    ['R01CA900001 to TL', 'grant R01CA900001'],
    ['R01CA900001 (to T.L.)', 'grant R01CA900001'],
    ['R01CA900001, to T.L. and O.N.', 'grant R01CA900001'],
    ['R01CA900001 awarded to T.L.', 'grant R01CA900001'],
    ['NIH grant R01CA900001 (NCI) to T.L.', 'grant R01CA900001'],
    ['5R01CA900001 to T.L.', 'grant R01CA900001'],
    ['CA900001 to T.L.', 'short CA900001'],
    ['P30 CA16042 to O.N.', 'grant P30CA016042'],
    ['R01CA900001 (T.L.)', 'grant R01CA900001'],
    ['R01CA900001 (JKL)', 'grant R01CA900001'],
    ['NIH CA 900001 [O.N.].', 'short CA900001'],
  ])('reads %j, which names the holder, as %j', (input, reading) => {
    expect(readingOf(input)).toBe(reading);
  });

  it.each([
    'R01CA900001 T.L.',
    'R01CA900001 renewed to 2025',
    'R01CA900001 tobacco',
    'R01CA900001 (renewed)',
    'R01CA9000010 to T.L.',
    'R01CA900 to T.L.',
  ])('refuses %j, whose words could be anything', (input) => {
    expect(parseProjectId(input)).toBeNull();
  });

  // One of the two would be lost.
  const SECOND = [
    ...[
      'R01CA900002',
      '5R01CA900002-01',
      'RO1 CA90O002',
      'R01 CA 900 002',
      'K99 HL90002',
      'HG2898',
    ],
    ...['HG 2898', 'HG-2019', 'R01HG2019', 'CA900002', '900002', '90002', '10000001', '03-05'],
    ...['HHSN999999900001E', '75N99900D00001', '90YR0059-05', 'OD-92-003', 'GS-10F-0050L'],
  ];
  it.each(SECOND)('refuses one with %s behind it, after a year and without', (second) => {
    for (const number of ['R01CA900001', '5R01CA900001-03', '3R01CA900001-03S1']) {
      for (const between of [' ', ', ', ' and ', ' to ', ' (', '; to T.L. and ']) {
        expect([number, between, readingOf(`${number}${between}${second}`)]).toEqual([
          number,
          between,
          null,
        ]);
      }
    }
  });
});

describe('an activity code', () => {
  it('keeps its letters whenever it is a listed one', () => {
    for (const { code } of ACTIVITY_CODES) {
      expect(parseProjectId(`${code}CA900001`)).toEqual({
        ...grant(null),
        core: `${code}CA900001`,
      });
      expect(readingOf(`NIH ${code} CA900001-01`)).toBe(`grant ${code}CA900001 ${code}CA900001-01`);
    }
  });

  // In no bundled table.
  it.each(['Q01', 'W99', 'J01'])(
    'keeps its letters when it is %s, which no table lists',
    (code) => {
      expect(readingOf(`${code}CA900001`)).toBe(`grant ${code}CA900001`);
    },
  );

  it.each([
    ['KL2TR900421', 'KL2TR900421'],
    ['UL1TR901881', 'UL1TR901881'],
    // K11 and KL1 are both listed, so this could be either.
    ['KLITR900421', 'KLITR900421'],
    // No listed code comes of it.
    ['QO1CA900001', 'QO1CA900001'],
  ])('is left as typed in %j', (input, core) => {
    const id = parseProjectId(input);
    expect(id).toMatchObject({ kind: 'grant', core });
    expect(id).not.toHaveProperty('note');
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

  it.each([
    ['10000001.', 10_000_001],
    ['(10000001),', 10_000_001],
    ['240638', 240_638],
    ['https://reporter.nih.gov/project-details/10000001.', 10_000_001],
    ['(https://reporter.nih.gov/project-details/10000001).', 10_000_001],
    ['NIH grant https://reporter.nih.gov/project-details/10000001', 10_000_001],
    ['NCI: reporter.nih.gov/search/Fake-Search_Id0/project-details/10000001', 10_000_001],
  ])('is read from %j, whatever stands around it', (input, applId) => {
    expect(parseProjectId(input)).toEqual({ kind: 'appl_id', applId });
  });

  // It could as well be a serial number, and as an application id it would open somebody else's award.
  it.each([
    'NIH grant 900001',
    'grant 900001',
    'award 900001',
    'no 900001',
    '#900001',
    'NIDDK 900001',
  ])(
    'is not read from %j, a bare number called a grant, and no code is made of the word',
    (input) => {
      expect(['other', undefined]).toContain(parseProjectId(input)?.kind);
    },
  );

  it.each(['0', '000', '10000001000', '99999999999999999999'])(
    'is not %j, a number no award can have',
    (input) => {
      expect(parseProjectId(input)).toBeNull();
    },
  );
});

describe('a base contract number', () => {
  it.each<[input: string, reading: string, note?: string]>([
    ['272201400008C', 'contract 272201400008C'],
    ['272-2014-00008C', 'contract 272201400008C'],
    [
      'HHSN272201400008C',
      'contract 272201400008C',
      'The HHSN prefix was dropped so 272201400008C matches both prefixed and unprefixed RePORTER rows.',
    ],
    [
      'HHSN-272-2014-00008C',
      'contract 272201400008C',
      'The HHSN prefix was dropped so 272201400008C matches both prefixed and unprefixed RePORTER rows.',
    ],
    [
      'hhsn999999900001e',
      'contract 999999900001E',
      'The HHSN prefix was dropped so 999999900001E matches both prefixed and unprefixed RePORTER rows.',
    ],
    [
      'NIH contract HHSN272201400008C/AI/NIAID NIH HHS/United States',
      'contract 272201400008C',
      'The HHSN prefix was dropped so 272201400008C matches both prefixed and unprefixed RePORTER rows.',
    ],
    [
      '(HHSN272201400008C).',
      'contract 272201400008C',
      'The HHSN prefix was dropped so 272201400008C matches both prefixed and unprefixed RePORTER rows.',
    ],
    ['HHSP233209900059I', 'contract HHSP233209900059I'],
    ['HHSP-233-2099-00059I', 'contract HHSP233209900059I'],
    ['HHSP233201500059I (ACF)', 'contract HHSP233201500059I'],
    ['75N93019C00051', 'contract 75N93019C00051'],
    ['75N93020D00005', 'contract 75N93020D00005'],
    ['75N-930-19-C-00051', 'contract 75N93019C00051'],
    ['75N93019C00051/AI/NIAID NIH HHS/United States', 'contract 75N93019C00051'],
    ['N01HC95160', 'contract N01HC95160 (N01HC095160)'],
    ['N01-HC-95159', 'contract N01HC95159 (N01HC095159)'],
    ['N01 HC 95160/HL/NHLBI NIH HHS/United States', 'contract N01HC95160 (N01HC095160)'],
    ['NO1-HC-95159', 'contract N01HC95159 (N01HC095159)', 'The activity code NO1 was read as N01.'],
    [
      'N01HC9516O',
      'contract N01HC95160 (N01HC095160)',
      'The serial number 9516O was read as 95160.',
    ],
  ])('reads %j as %j', (input, reading, note) => {
    expect(readingOf(input)).toBe(reading);
    const id = parseProjectId(input);
    expect(id !== null && 'note' in id ? id.note : undefined).toBe(note);
  });

  it('extracts normalized base contract numbers with contractBaseOf and rejects off-family shapes', () => {
    expect(contractBaseOf('272201400008C-0-0-1')).toBe('272201400008C');
    expect(contractBaseOf('HHSN263201200031I-01')).toBe('263201200031I');
    expect(contractBaseOf('263201200031I-0-27100001-1')).toBe('263201200031I');
    expect(contractBaseOf('HHSP233201500059I/ HHSP23337010T')).toBe('HHSP233201500059I');
    expect(contractBaseOf('75N93020D00005-P00005-759302000001-3')).toBe('75N93020D00005');
    expect(contractBaseOf('N01HC95160-16-0-0')).toBe('N01HC95160');
    expect(contractBaseOf('N01HC95160')).toBe('N01HC95160');
    // Off-family or non-contract numbers return null.
    expect(contractBaseOf('GS-10F-0050L/HHSP233201500115G')).toBeNull();
    expect(contractBaseOf('HHSP23320095631WC-01')).toBeNull();
    expect(contractBaseOf('HHSP23337003T-03')).toBeNull();
    expect(contractBaseOf('N01HC095160-000')).toBeNull();
    expect(contractBaseOf('233-03-0034-10')).toBeNull();
    expect(contractBaseOf('5R01CA240638-03')).toBeNull();
    expect(contractBaseOf(null)).toBeNull();
    expect(zeroFilledContractCore('N01HC95160')).toBe('N01HC095160');
    expect(zeroFilledContractCore('272201400008C')).toBeNull();
  });
});

describe('a contract number', () => {
  it.each([
    ['75N99900D00001-P00005-759990000001-3', '75N99900D00001-P00005-759990000001-3'],
    ['75n99900d00001-0-1', '75N99900D00001-0-1'],
    ['75N999.00D1', '75N999.00D1'],
    // Older ones have no letter in them.
    ['999-03-0099-10', '999-03-0099-10'],
    ['233-03-0034-10', '233-03-0034-10'],
    ['90YR0059-05', '90YR0059-05'],
    ['OD-92-003', 'OD-92-003'],
    ['GS-10F-0050L/HHSP233209900115G', 'GS-10F-0050L/HHSP233209900115G'],
    ['HHSP23320095631WC-01', 'HHSP23320095631WC-01'],
    ['HHSP23337003T-03', 'HHSP23337003T-03'],
    // These open like a grant number. The three numbers at the end are what a grant never has.
    ['N01HC95160-27-0-1', 'N01HC95160-27-0-1'],
    ['N01HC095159-19-0-0', 'N01HC095159-19-0-0'],
    ['n01-hc-95160-27-0-1', 'N01HC95160-27-0-1'],
    ['N01AI15416-26-0-11', 'N01AI15416-26-0-11'],
    // Some are on file with a space in them, so spaces never count.
    ['HHSP233209900059I/ HHSP23399010T', 'HHSP233209900059I/HHSP23399010T'],
  ])('is kept whole, spaces aside: %j', (input, projectNum) => {
    expect(parseProjectId(input)).toEqual({ kind: 'other', projectNum });
  });
});

describe('an older contract', () => {
  it.each([
    ['N01HC900159', 'grant N01HC900159'],
    ['N01HC900049-013', 'grant N01HC900049 N01HC900049-013'],
    ['N01ES900700-005042', 'grant N01ES900700 N01ES900700-005042'],
  ])('is read like a grant when it is numbered like one: %j', (input, reading) => {
    expect(readingOf(input)).toBe(reading);
  });

  // The first is on file as the core number of contracts that have nothing else in common.
  it.each(['N01HC95160-', 'N01HC95160-27-', 'N01HC95160-27-0', 'N01HC95160-27-0-1-2'])(
    'is refused as %j, a part of its number or more than that',
    (input) => {
      expect(parseProjectId(input)).toBeNull();
    },
  );
});

describe('anything else', () => {
  it.each(['', '   ', '\n\t', '-', '---', '?', 'cancer', 'null', '*', '\u0000'])(
    'is refused: %j',
    (input) => {
      expect(parseProjectId(input)).toBeNull();
    },
  );

  it('is never read as a grant when it goes on for 100,000 characters', () => {
    for (const input of ['1'.repeat(100_000), `5${'-'.repeat(100_000)}`, 'R01CA'.repeat(20_000)]) {
      expect(parseProjectId(input)?.kind).not.toBe('grant');
    }
  });

  // Processor time, which other work on the machine doesn't add to.
  it.each<[name: string, input: string]>([
    ['funders', 'NIH'.repeat(33_333)],
    ['funders whose names begin alike', 'NIAAANIANIAID'.repeat(7_700)],
    ['words that can be split two ways', 'NOS.NO.'.repeat(14_300)],
    ['funders in front of a number', `${'NIH/'.repeat(25_000)}R01CA900001`],
    ['brackets', '('.repeat(100_000)],
    ['brackets after a number', `R01CA900001${')'.repeat(100_000)}x`],
    ['funders after a number', `R01CA900001${'NIH'.repeat(33_333)}x`],
    ["letters in PubMed's ending", `R01CA900001/CA/${'NIH'.repeat(33_333)}1`],
    ['letters O', `CA${'O'.repeat(100_000)}`],
    ['digits after its year', `R01CA900001-${'0'.repeat(100_000)}`],
    ['suffixes and a number', `R01CA900001-03${'A1'.repeat(50_000)} R01CA900002`],
    ['words and a number', `R01CA900001-03 ${'to '.repeat(33_333)}R01CA900002`],
    ['letters O behind its year, and a number', `R01CA900001-03 ${'O'.repeat(100_000)} HG2898`],
    ['institute codes and a number', `R01CA900001-03 ${'CA-'.repeat(33_333)}HG2898`],
    ['calendar years and a number', `R01CA900001-03 ${'2019 '.repeat(20_000)}HG2898`],
    ['spaces and a number', `R01CA900001-03${' '.repeat(100_000)}HG2898`],
    ['words without a year', `R01CA900001 ${'to '.repeat(33_333)}1`],
    ['initials', `R01CA900001 (${'T.'.repeat(50_000)})`],
    ['slashes', '/'.repeat(100_000)],
    ['an address that goes on', `reporter.nih.gov/search/${'a'.repeat(100_000)}`],
    ['labels of an address', 'a.'.repeat(50_000)],
    ['accents', `R01CA900001${'\u0301\u0323'.repeat(50_000)}`],
    ['HHS prefixes before a contract', `${'HHS'.repeat(33_333)}272201400008C`],
    ['HHSN hyphens', 'HHSN-'.repeat(20_000)],
    ['contract with trailing brackets', `HHSN272201400008C${')'.repeat(100_000)}x`],
    ['contract with PubMed tail', `75N93019C00051/AI/${'NIH'.repeat(33_333)}1`],
  ])(
    'is refused in time that grows with it when it is 100,000 characters of %s',
    (_name, input) => {
      const cpuMs = cpuStopwatch();
      const kind = parseProjectId(input)?.kind;
      expect(['other', undefined]).toContain(kind);
      expect(cpuMs()).toBeLessThan(250);
    },
  );

  it.each<[name: string, input: string]>([
    ['spaces before contract base', `${' '.repeat(100_000)}272201400008C-0-0-1`],
    ['long contract suffix', `75N93020D00005-${'0-'.repeat(50_000)}1`],
    ['long non-contract prefix', `${'GS-10F-'.repeat(15_000)}/HHSP233201500115G`],
  ])('runs contractBaseOf linearly on 100,000+ characters of %s', (_name, input) => {
    const cpuMs = cpuStopwatch();
    contractBaseOf(input);
    expect(cpuMs()).toBeLessThan(250);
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

  it('reads the same however it is typed', async () => {
    const separator = fc.constantFrom('', ' ', '-', ' - ');
    await fc.assert(
      fc.property(parts, separator, fc.boolean(), (part, between, isLower) => {
        const { activity, ic, serial, suffix, type, year } = part;
        const typed = `${[type, activity, ic, serial].join(between)}-${year}${suffix}`;
        expect(parseProjectId(isLower ? typed.toLowerCase() : typed)).toEqual({
          kind: 'grant',
          core: `${activity}${ic}${serial}`,
          icCode: ic,
          projectNum: `${type}${activity}${ic}${serial}-${year}${suffix}`,
          serial,
          type,
        });
      }),
    );
  });

  it('is never read as another one in silence when digits are lost or added', async () => {
    await fc.assert(
      fc.property(parts, fc.integer({ min: 1, max: 5 }), digits(1), (part, kept, added) => {
        const { activity, ic, serial } = part;
        const cut = serial.slice(0, kept);
        const read = parseProjectId(`${activity}${ic}${cut}`);
        if (kept < 4) expect(read).toBeNull();
        else if (kept === 5 && /^N\d{2}$/.test(activity)) {
          expect(read).toEqual({
            kind: 'contract',
            base: `${activity}${ic}${cut}`,
            zeroFilledCore: `${activity}${ic}0${cut}`,
          });
        } else
          expect(read).toMatchObject({ note: expect.stringContaining(`${cut} was filled to`) });
        expect(parseProjectId(`${activity}${ic}${serial}${added}`)).toBeNull();
      }),
    );
  });

  it('is read through every form at once', async () => {
    const lead = fc.constantFrom(
      ...['', 'NIH ', 'NIH/NCI grant no. ', '#', '(', 'USPHS Grant ', 'NIAAA award: ', '[NIH '],
    );
    const tail = fc.constantFrom(
      ...['', '.', ',', ')', ').', ' (NCI)', '/CA/NCI NIH HHS/United States', '/CA/NCI NIH HHS).'],
      ...[' to T.L.', ' (to O.N.)', ' (T.L.)', ' (NCI) to T.L. and O.N.'],
    );
    const code = fc.constantFrom<[typed: string, read: string | null]>(
      ['R01', 'R01'],
      ['RO1', 'R01'],
      ['UOI', 'U01'],
      ['UL1', 'UL1'],
      ['ZIA', 'ZIA'],
      ['', null],
      ['K99/R00', null],
      ['K99/ROO', null],
    );
    const serial = fc.constantFrom<[typed: string, read: string]>(
      ['240638', '240638'],
      ['16042', '016042'],
      ['2898', '002898'],
      ['O7759', '007759'],
      ['24O638', '240638'],
    );
    const year = fc.constantFrom<[typed: string, read: string]>(
      ['', ''],
      ['-03', '-03'],
      ['-3', '-03'],
      ['-05A1', '-05A1'],
      ['/01A1S2', '-01A1S2'],
    );
    await fc.assert(
      fc.property(
        fc.record({ code, ic: letters(2), lead, serial, tail, year }),
        fc.constantFrom('', '5', '4N'),
        fc.constantFrom('', ' ', '-', '/', ' - '),
        fc.boolean(),
        (part, type, between, isLower) => {
          const isTyped = part.code[0] !== '';
          const typed = `${part.lead}${[isTyped ? type : '', part.code[0], part.ic, part.serial[0]]
            .filter(Boolean)
            .join(between)}${part.year[0]}${part.tail}`;
          const number = `${part.code[1] ?? ''}${part.ic}${part.serial[1]}`;
          const award = `${part.code[1] === null ? '' : type}${number}${part.year[1]}`;
          expect(readingOf(isLower ? typed.toLowerCase() : typed)).toBe(
            `${part.code[1] === null ? 'short' : 'grant'} ${number}${part.year[1] && ` ${award}`}`,
          );
        },
      ),
      { numRuns: 2000 },
    );
  });
});

describe('a number that version 0.1.1 read', () => {
  /** What it took: a year, then any letters and digits, once the spaces were gone. */
  const READ_BEFORE =
    /^(\d[CN]?)?-?([A-Z][A-Z0-9]{2})-?([A-Z]{2})-?(\d{6})(?:-(\d{1,2})([A-Z0-9]*))?$/;

  it('is still read as the same grant, whatever words follow its year', async () => {
    const typed = fc.record({
      code: fc.constantFrom('R01', 'P30', 'UL1', 'ZIA', 'DP1', 'K99'),
      gap: fc.constantFrom(' ', '  ', '\n'),
      ic: fc.constantFrom('CA', 'OD', 'HL', 'NH'),
      separator: fc.constantFrom('', ' ', '-', ' - '),
      serial: fc.constantFrom('900001', '016042', '000421'),
      suffix: fc.constantFrom('', 'A1', 'S1', 'S12', 'A1S2', 'A', 'X1', 'S2A1X1R1'),
      type: fc.constantFrom('', '5', '3', '4N', '4C'),
      words: fc.array(
        fc.constantFrom(
          ...['to', 'TL', 'T', 'O', 'of', 'or', 'REVISED', 'supplement', 'core', 'C', 'NIH', 'NCI'],
          ...['R01', 'S1', 'A1', 'Y2', '3', '04', '2019', 'FY2019', '5001', '0012', 'aging'],
        ),
        { maxLength: 4 },
      ),
      year: fc.constantFrom('03', '3', '40', '103', '2019'),
    });
    await fc.assert(
      fc.property(typed, fc.boolean(), (part, isLower) => {
        const { code, gap, ic, separator, serial, suffix, type, words, year } = part;
        // A lone digit and another after a space can be one year.
        fc.pre(year.length > 1 || suffix !== '' || !/^\d/.test(words[0] ?? ''));
        const number = [type, code, ic, serial].filter(Boolean).join(separator);
        const input = [`${number}-${year}${suffix}`, ...words].join(gap);
        const before = READ_BEFORE.exec(input.replace(/\s+/g, '').toUpperCase());
        expect(before?.slice(2, 5)).toEqual([code, ic, serial]);
        expect(parseProjectId(isLower ? input.toLowerCase() : input)).toMatchObject({
          kind: 'grant',
          core: `${code}${ic}${serial}`,
          // It opens with the award-year as typed. A suffix set apart by a space belongs to it too.
          projectNum: expect.stringMatching(
            `^${type}${code}${ic}${serial}-${year.padStart(2, '0')}${suffix}`,
          ),
        });
      }),
      { numRuns: 3000 },
    );
  });
});

describe('any text', () => {
  /** Pieces of numbers in any order, most of which make none. */
  const numberLike = fc
    .array(
      fc.constantFrom(
        ...['NIH', 'grant', 'no.', 'R01', 'RO1', 'K99', 'CA', 'HL', '16042', '240638', 'O7759'],
        ...['5', '-', '/', '-03', 'A1', 'S1', '(', ')', '.', ' ', '-0-1', 'N01', '/CA/NCI'],
        ...['HHSN', 'HHSP', '272201400008C', '75N93019C00051', '95160'],
        ...[' to ', 'T.L.', '2019', ' renewed'],
      ),
      { minLength: 1, maxLength: 8 },
    )
    .map((pieces) => pieces.join(''));

  it('gives an answer that reads back as itself, or none', async () => {
    await fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: 'binary' }), numberLike), (input) => {
        const parsed = parseProjectId(input);
        if (parsed === null) return;
        // Written out whole it has nothing left to correct. Its type digit is written only before a year.
        expect({ ...parseProjectId(writtenAs(parsed)), type: undefined }).toEqual({
          ...parsed,
          note: undefined,
          type: undefined,
        });
      }),
    );
  });
});
