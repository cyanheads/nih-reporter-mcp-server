/**
 * @fileoverview Properties of the bundled code tables that a bad edit would break: unique keys, complete
 * lookups, sizes, and a few entries known from the source documents.
 * @module tests/data/bundled-tables.test
 */

import { describe, expect, it } from 'vitest';
import * as activityCodes from '@/data/activity-codes.js';
import * as agencies from '@/data/agencies.js';
import * as awardTypes from '@/data/award-types.js';
import * as countries from '@/data/countries.js';
import * as departments from '@/data/departments.js';
import * as fundingMechanisms from '@/data/funding-mechanisms.js';
import * as ics from '@/data/ics.js';
import * as organizationTypes from '@/data/organization-types.js';
import * as spendingCategories from '@/data/spending-categories.js';
import * as usStates from '@/data/us-states.js';

const { ACTIVITY_CODE_BY_CODE, ACTIVITY_CODES } = activityCodes;
const { AGENCIES, AGENCY_BY_CODE } = agencies;
const { AWARD_TYPE_BY_CODE, AWARD_TYPES } = awardTypes;
const { COUNTRIES, COUNTRY_BY_CODE, UK_CONSTITUENT_NATIONS, US_TERRITORY_REFUSALS } = countries;
const { DEPARTMENTS } = departments;
const { FUNDING_MECHANISMS } = fundingMechanisms;
const { IC_BY_CODE, ICS, ICS_BY_ABBREVIATION } = ics;
const { ORGANIZATION_TYPE_BY_CODE, ORGANIZATION_TYPE_CODES, ORGANIZATION_TYPES } =
  organizationTypes;
const { RETIRED_SPENDING_CATEGORIES, SPENDING_CATEGORIES, SPENDING_CATEGORY_BY_ID } =
  spendingCategories;
const { US_STATE_BY_CODE, US_STATES } = usStates;

/** Values that appear more than once. */
const repeated = <T>(values: readonly T[]) =>
  values.filter((value, index) => values.indexOf(value) !== index);

/** Text fields of an entry that are empty or carry space at either end. */
const untidy = (entries: readonly object[]) =>
  entries
    .flatMap((entry) => Object.values(entry))
    .filter((value) => typeof value === 'string' && (value === '' || value !== value.trim()));

describe.each([
  { module: activityCodes, name: 'activity-codes', rows: ACTIVITY_CODES },
  { module: agencies, name: 'agencies', rows: AGENCIES },
  { module: awardTypes, name: 'award-types', rows: AWARD_TYPES },
  { module: countries, name: 'countries', rows: COUNTRIES },
  { module: departments, name: 'departments', rows: DEPARTMENTS },
  { module: fundingMechanisms, name: 'funding-mechanisms', rows: FUNDING_MECHANISMS },
  { module: ics, name: 'ics', rows: ICS },
  { module: organizationTypes, name: 'organization-types', rows: ORGANIZATION_TYPES },
  { module: spendingCategories, name: 'spending-categories', rows: SPENDING_CATEGORIES },
  { module: usStates, name: 'us-states', rows: US_STATES },
])('$name', ({ module, rows }) => {
  it('says where it came from and when', () => {
    expect(module.SOURCE.length).toBeGreaterThan(10);
    expect(module.AS_OF).toMatch(/^20\d\d-[01]\d-[0-3]\d$/);
  });

  it('holds no empty text and no stray space at the ends', () => {
    expect(untidy(rows)).toEqual([]);
  });
});

describe.each<{ key: string; lookup: ReadonlyMap<unknown, unknown>; rows: readonly object[] }>([
  { key: 'code', lookup: ACTIVITY_CODE_BY_CODE, rows: ACTIVITY_CODES },
  { key: 'code', lookup: AGENCY_BY_CODE, rows: AGENCIES },
  { key: 'code', lookup: AWARD_TYPE_BY_CODE, rows: AWARD_TYPES },
  { key: 'code', lookup: COUNTRY_BY_CODE, rows: COUNTRIES },
  { key: 'code', lookup: IC_BY_CODE, rows: ICS },
  { key: 'code', lookup: ORGANIZATION_TYPE_BY_CODE, rows: ORGANIZATION_TYPE_CODES },
  { key: 'id', lookup: SPENDING_CATEGORY_BY_ID, rows: SPENDING_CATEGORIES },
  { key: 'code', lookup: US_STATE_BY_CODE, rows: US_STATES },
])('the lookup of $rows.length rows by $key', ({ key, lookup, rows }) => {
  const keyOf = (row: object) => new Map(Object.entries(row)).get(key);

  it('has one row per key', () => {
    expect(repeated(rows.map(keyOf))).toEqual([]);
  });

  it('finds every row and nothing else', () => {
    expect(rows.filter((row) => lookup.get(keyOf(row)) !== row)).toEqual([]);
    expect(lookup.size).toBe(rows.length);
  });
});

describe('institutes and centers', () => {
  it('has the 63 pairs seen on award rows and two from the data-elements document', () => {
    expect(ICS).toHaveLength(65);
    expect(IC_BY_CODE.get('RG')).toMatchObject({ abbreviation: 'CSR', agency: 'NIH' });
    expect(ICS_BY_ABBREVIATION.get('CIT')).toHaveLength(1);
  });

  it('groups every code under its abbreviation', () => {
    expect([...ICS_BY_ABBREVIATION.values()].flat()).toHaveLength(65);
    for (const [abbreviation, group] of ICS_BY_ABBREVIATION) {
      expect(group.every((ic) => ic.abbreviation === abbreviation)).toBe(true);
    }
  });

  it.each([
    ['NCI', 'CA', ['CB', 'CM', 'CN', 'CO', 'CP']],
    ['NHLBI', 'HL', ['HB', 'HC', 'HR', 'HV']],
  ])('has %s stand behind %s and none of its other codes', (abbreviation, principal, others) => {
    const group = ICS_BY_ABBREVIATION.get(abbreviation) ?? [];
    const codes = (isPrincipal: boolean) =>
      group
        .filter((ic) => ic.principal === isPrincipal)
        .map(({ code }) => code)
        .toSorted();
    expect(codes(true)).toEqual([principal]);
    expect(codes(false)).toEqual(others);
  });

  it('has no principal code for SAMHSA', () => {
    const group = ICS_BY_ABBREVIATION.get('SAMHSA') ?? [];
    expect(group.map(({ code, principal }) => [code, principal])).toEqual([
      ['SM', false],
      ['SP', false],
      ['SU', false],
    ]);
  });

  it('makes a code principal when its abbreviation has no other', () => {
    const alone = [...ICS_BY_ABBREVIATION.values()].filter((group) => group.length === 1).flat();
    expect(alone.filter((ic) => !ic.principal)).toEqual([]);
    expect(alone).toHaveLength(51);
  });

  it('names an agency from the agency table, or none', () => {
    expect(ICS.filter(({ agency }) => agency !== null && !AGENCY_BY_CODE.has(agency))).toEqual([]);
  });

  it.each([
    ['GM', 'NIGMS', 'NIH'],
    ['HS', 'AHRQ', 'AHRQ'],
    ['PE', 'DM,BHP', 'HRSA'],
    ['VA', 'VA', 'VA'],
  ])('files %s as %s of %s', (code, abbreviation, agency) => {
    expect(IC_BY_CODE.get(code)).toMatchObject({ abbreviation, agency, principal: true });
  });
});

describe('agencies', () => {
  it('lists the eight that RePORTER publishes, and what each says about amounts', () => {
    expect(AGENCIES.map(({ code }) => code).toSorted()).toEqual([
      'ACF',
      'AHRQ',
      'ALLCDC',
      'FDA',
      'HRSA',
      'NIH',
      'SAMHSA',
      'VA',
    ]);
    expect(AGENCY_BY_CODE.get('VA')?.amounts).toMatch(/never/);
  });
});

describe('activity codes', () => {
  it('has the 258 on NIH’s list and 137 seen only on award rows, sorted by code', () => {
    expect(ACTIVITY_CODES.filter(({ listed }) => listed)).toHaveLength(258);
    expect(ACTIVITY_CODES.filter(({ listed }) => !listed)).toHaveLength(137);
    const codes = ACTIVITY_CODES.map(({ code }) => code);
    expect(codes).toEqual([...codes].sort());
  });

  it('titles every listed code and no other', () => {
    expect(ACTIVITY_CODES.filter(({ listed, title }) => listed !== (title !== null))).toEqual([]);
  });

  it('gives no category to a code that is not listed', () => {
    expect(ACTIVITY_CODES.filter(({ category, listed }) => !listed && category !== null)).toEqual(
      [],
    );
  });

  it('writes each code as a capital and two more capitals or digits', () => {
    expect(ACTIVITY_CODES.filter(({ code }) => !/^[A-Z][A-Z\d]{2}$/.test(code))).toEqual([]);
  });

  it.each(['R01', 'R21', 'U54', 'P30', 'K99', 'F31', 'T32'])('lists %s', (code) => {
    expect(ACTIVITY_CODE_BY_CODE.get(code)?.listed).toBe(true);
  });

  it.each([
    'R29',
    'N01',
    'I01',
    'Z01',
    'Z02',
    'ZIA',
    'ZIB',
    'ZIC',
    'ZID',
    'ZIE',
    'ZIF',
    'ZIG',
    'ZIH',
    'ZII',
    'ZIJ',
    'ZIK',
    'R10',
    'Y01',
    'OT3',
    'IS1',
  ])('knows %s', (code) => {
    expect(ACTIVITY_CODE_BY_CODE.has(code)).toBe(true);
  });
});

describe('spending categories', () => {
  it('has 349, each id one the source accepts', () => {
    expect(SPENDING_CATEGORIES).toHaveLength(349);
    expect(
      SPENDING_CATEGORIES.filter(({ id }) => !Number.isInteger(id) || id < 1 || id > 32_767),
    ).toEqual([]);
  });

  it('names each category once', () => {
    expect(repeated(SPENDING_CATEGORIES.map(({ name }) => name.toLowerCase()))).toEqual([]);
  });

  it.each([
    [132, 'Cancer'],
    [40, "Alzheimer's Disease"],
    [120, 'Breast Cancer'],
    [5680, 'Biodefense and Related Countermeasures'],
  ])('names %i %s', (id, name) => {
    expect(SPENDING_CATEGORY_BY_ID.get(id)?.name).toBe(name);
  });

  it('points the retired id 98 at the id that took over its category', () => {
    expect(SPENDING_CATEGORY_BY_ID.has(98)).toBe(false);
    expect(RETIRED_SPENDING_CATEGORIES.get(98)).toBe(5680);
  });

  it('retires only ids that are gone, in favor of ids that are there', () => {
    for (const [retired, current] of RETIRED_SPENDING_CATEGORIES) {
      expect(SPENDING_CATEGORY_BY_ID.has(retired)).toBe(false);
      expect(SPENDING_CATEGORY_BY_ID.has(current)).toBe(true);
    }
  });
});

describe('funding mechanisms', () => {
  it('has the twelve codes the source’s filter takes', () => {
    expect(FUNDING_MECHANISMS.map(({ code }) => code).toSorted()).toEqual([
      'CO',
      'IAA',
      'IM',
      'NSRDC',
      'OR',
      'Other',
      'RC',
      'RP',
      'SB',
      'SRDC',
      'TI',
      'TR',
    ]);
  });

  it('knows contracts by the words on their rows', () => {
    expect(repeated(FUNDING_MECHANISMS.map(({ code }) => code))).toEqual([]);
    expect(FUNDING_MECHANISMS.find(({ code }) => code === 'NSRDC')?.rowText).toBe(
      'R and D Contracts',
    );
  });

  it('spells no two mechanisms alike on a row', () => {
    const texts = FUNDING_MECHANISMS.map(({ rowText }) => rowText).filter((text) => text !== null);
    expect(repeated(texts)).toEqual([]);
  });
});

describe('award types', () => {
  it('has the nine digits and the two halves of type 4', () => {
    expect(AWARD_TYPES.map(({ code }) => code).toSorted()).toEqual([
      '1',
      '2',
      '3',
      '4',
      '4C',
      '4N',
      '5',
      '6',
      '7',
      '8',
      '9',
    ]);
  });

  it.each([
    ['1', /^New$/],
    ['3', /^Supplement$/],
    ['5', /^Noncompeting continuation$/],
    ['7', /^Change of grantee institution$/],
  ])('names type %s', (code, name) => {
    expect(AWARD_TYPE_BY_CODE.get(code)?.name).toMatch(name);
  });
});

describe('organization types', () => {
  it('has each pair of code and name once', () => {
    expect(repeated(ORGANIZATION_TYPES.map(({ code, name }) => `${code} ${name}`))).toEqual([]);
  });

  it('says what each of the five codes means', () => {
    expect(ORGANIZATION_TYPE_CODES).toEqual([
      { code: '10', name: 'Higher education' },
      { code: '20', name: 'Research institutes' },
      { code: '30', name: 'Independent hospitals' },
      { code: 'NP', name: 'Other nonprofits' },
      { code: 'FP', name: 'For-profits' },
    ]);
  });

  it('uses only those five codes, or none', () => {
    const known = new Set<string | null>(['10', '20', '30', 'FP', 'NP', null]);
    expect(ORGANIZATION_TYPES.filter(({ code }) => !known.has(code))).toEqual([]);
  });

  it('leaves out the placeholders', () => {
    expect(ORGANIZATION_TYPES.filter(({ name }) => /^(n\/?a|unavailable)$/i.test(name))).toEqual(
      [],
    );
  });

  it.each([
    ['10', 'SCHOOLS OF MEDICINE'],
    ['10', 'COLLEGES OF PODIATRIC MEDICINE'],
    ['10', 'PHYSICAL/OCCUPATIONAL THERAPY'],
    ['20', 'Research Institutes'],
    ['30', 'Independent Hospitals'],
    ['NP', 'Other Domestic Non-Profits'],
    ['FP', 'Domestic For-Profits'],
  ])('files under %s: %s', (code, name) => {
    expect(ORGANIZATION_TYPES).toContainEqual({ code, name });
  });
});

describe('departments', () => {
  it('has 46, the literal NONE among them', () => {
    const names = DEPARTMENTS.map(({ name }) => name);
    expect(names).toHaveLength(46);
    expect(repeated(names)).toEqual([]);
    expect(names).toEqual(expect.arrayContaining(['NONE', 'INTERNAL MEDICINE/MEDICINE']));
  });

  it('spells them in capitals, as rows do', () => {
    expect(DEPARTMENTS.filter(({ name }) => name !== name.toUpperCase())).toEqual([]);
  });
});

describe('states', () => {
  it('has 50 states, the District of Columbia, and the five territories', () => {
    expect(US_STATES).toHaveLength(56);
    for (const code of ['DC', 'AS', 'GU', 'MP', 'PR', 'VI']) {
      expect(US_STATE_BY_CODE.has(code)).toBe(true);
    }
  });

  it('writes each code as two capitals, and each name once', () => {
    expect(US_STATES.filter(({ code }) => !/^[A-Z]{2}$/.test(code))).toEqual([]);
    expect(repeated(US_STATES.map(({ name }) => name))).toEqual([]);
  });

  it.each([
    ['WA', 'Washington'],
    ['MN', 'Minnesota'],
    ['PR', 'Puerto Rico'],
  ])('names %s %s', (code, name) => {
    expect(US_STATE_BY_CODE.get(code)?.name).toBe(name);
  });
});

describe('countries', () => {
  const foldKey = (value: string) =>
    value
      .replace(/\p{M}+/gu, '')
      .normalize('NFD')
      .replace(/\p{M}+/gu, '')
      .replace(/['’.]/g, '')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();

  it('has 201 entries in capitals, sorted by code, with clean aliases and valid companions', () => {
    expect(COUNTRIES).toHaveLength(201);
    const codes = COUNTRIES.map(({ code }) => code);
    expect(codes).toEqual([...codes].sort());
    expect(COUNTRIES.filter(({ code }) => code !== code.toUpperCase())).toEqual([]);
    for (const country of COUNTRIES) {
      for (const alias of country.aliases ?? []) {
        expect(alias).toBe(alias.trim());
        expect(alias.length).toBeGreaterThan(0);
      }
      for (const companion of country.also ?? []) {
        expect(COUNTRY_BY_CODE.has(companion)).toBe(true);
      }
    }
  });

  it('has no alias or spelling collision across countries and refused lists', () => {
    const owners = new Map<string, string>();
    const collisions: string[] = [];
    const claim = (key: string, owner: string) => {
      const held = owners.get(key);
      if (held && held !== owner) collisions.push(`${key}: ${held} vs ${owner}`);
      else owners.set(key, owner);
    };
    for (const country of COUNTRIES) {
      for (const spelling of [country.code, country.name, ...(country.aliases ?? [])]) {
        claim(foldKey(spelling), country.code);
      }
    }
    for (const nation of UK_CONSTITUENT_NATIONS) claim(foldKey(nation), `UK:${nation}`);
    for (const territory of US_TERRITORY_REFUSALS) {
      for (const alias of territory.aliases) claim(foldKey(alias), `US:${territory.stateCode}`);
    }
    expect(collisions).toEqual([]);
  });

  it.each([
    'TANZANIA U REP',
    'CONGO DEM REP',
    'DOMINICAN REP',
    "COTE D'IVOIRE",
    'SOUTH KOREA',
    'KOREA REP OF',
    'BURKINA',
    'ST LUCIA',
    'ST KITTS/NEVIS',
    'TRINIDAD/TOBA',
    'PAPUA N GUINEA',
    'FED MICRONESIA',
    'HONG KONG',
    'TAIWAN',
    'NEW CALEDONIA',
    'CZECH REPUBLIC',
    'TURKEY',
    'RUSSIA',
    'VIETNAM',
    'ESWATINI',
    'GAMBIA',
    'BAHAMAS',
    'GUINEA-BISSAU',
    'MOLDOVA',
    'SERBIA',
    'IRAN',
    'MYANMAR',
    'NIGER',
  ])('lists %s', (code) => {
    expect(COUNTRY_BY_CODE.has(code)).toBe(true);
  });
});
