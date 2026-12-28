/**
 * @fileoverview How one NIH row becomes an award-year, and the columns every staged table promises.
 * @module tests/services/funding/award-row.test
 */

import { describe, expect, it } from 'vitest';
import { toProjectRecord } from '@/mcp-server/tools/project-record.js';
import {
  AWARD_ROW_FIELDS,
  AWARD_YEAR_COLUMNS,
  AWARD_YEAR_IC_COLUMNS,
  type AwardRow,
  COHORT_COLUMNS,
  COHORT_MEMBER_COLUMNS,
  type Column,
  cleanText,
  includeFields,
  personName,
  toAwardRow,
} from '@/services/funding/award-row.js';
import { UpstreamProjectSchema } from '@/services/reporter/reporter-schemas.js';
import type { UpstreamProject } from '@/services/reporter/types.js';
import { FULL_SOURCE_ROW } from '../../fixtures/full-project.js';
import { asRequested, upstreamRow } from '../../helpers/award-rows.js';
import { cpuStopwatch } from '../../helpers/cpu.js';

const mapped = (overrides: Partial<UpstreamProject> = {}) => toAwardRow(upstreamRow(overrides));

const FULL_AWARD_ROW: AwardRow = {
  appl_id: 10_990_077,
  project_key: 'P30AG900077',
  core_project_num: 'P30AG900077',
  project_num: '5P30AG900077-12',
  subproject_id: '5417',
  title: 'Tidal memory in invented molluscs',
  fiscal_year: 2023,
  agency_code: 'NIH',
  administering_ic: 'NIA',
  administering_ic_code: 'AG',
  activity_code: 'P30',
  award_type: '5',
  funding_mechanism: 'Research Centers',
  opportunity_number: 'PAR-00-077',
  study_section: 'TIDE',
  study_section_name: 'Tidal Studies Study Section[TIDE]',
  org_name: 'WESTERMOOR MARINE INSTITUTE',
  org_ipf_code: '9900077',
  org_type_code: '20',
  org_type_name: 'Research Institutes',
  org_department: 'ZOOLOGY',
  org_city: 'GULLHAVEN',
  org_state: 'ME',
  org_country: 'UNITED STATES',
  congressional_district: 'ME-01',
  award_amount: 1_234_567,
  direct_cost: 800_001,
  indirect_cost: 434_566,
  is_multiyear: false,
  is_active: true,
  project_start: '2011-04-02',
  project_end: '2026-03-30',
  budget_start: '2023-04-01',
  budget_end: '2024-03-31',
  award_notice_date: '2023-03-09',
  date_added: '2023-03-12',
  funders: [
    { ic: 'NIAAA', ic_code: 'AA', amount: 1_000_000 },
    { ic: 'NCI', ic_code: 'CA', amount: 234_567 },
  ],
};

/** A row that says nothing beyond which award-year it is. */
const EMPTY_AWARD_ROW: AwardRow = {
  appl_id: 10_990_078,
  project_key: '10990078',
  core_project_num: null,
  project_num: null,
  subproject_id: null,
  title: null,
  fiscal_year: 1990,
  agency_code: null,
  administering_ic: null,
  administering_ic_code: null,
  activity_code: null,
  award_type: null,
  funding_mechanism: null,
  opportunity_number: null,
  study_section: null,
  study_section_name: null,
  org_name: null,
  org_ipf_code: null,
  org_type_code: null,
  org_type_name: null,
  org_department: null,
  org_city: null,
  org_state: null,
  org_country: null,
  congressional_district: null,
  award_amount: null,
  direct_cost: null,
  indirect_cost: null,
  is_multiyear: null,
  is_active: null,
  project_start: null,
  project_end: null,
  budget_start: null,
  budget_end: null,
  award_notice_date: null,
  date_added: null,
  funders: [],
};

const IDENTITY = { appl_id: 10_990_078, fiscal_year: 1990 };

describe('toAwardRow', () => {
  it('maps every column of a full row', () => {
    expect(toAwardRow(UpstreamProjectSchema.parse(FULL_SOURCE_ROW))).toEqual(FULL_AWARD_ROW);
  });

  it('asks the source for every field it reads', () => {
    const answered = asRequested(UpstreamProjectSchema.parse(FULL_SOURCE_ROW), AWARD_ROW_FIELDS);
    expect(toAwardRow(answered)).toEqual(FULL_AWARD_ROW);
  });

  it('reads a field the source left out as null', () => {
    expect(toAwardRow(IDENTITY)).toEqual(EMPTY_AWARD_ROW);
  });

  it('reads null fields and objects of nulls as null', () => {
    const nulls = Object.fromEntries(
      Object.keys(UpstreamProjectSchema.shape).map((name) => [name, null]),
    );
    const row = UpstreamProjectSchema.parse({
      ...nulls,
      ...IDENTITY,
      agency_ic_admin: { abbreviation: null, code: null, name: null },
      full_study_section: { name: null, srg_code: null },
      organization: {
        dept_type: null,
        org_city: null,
        org_country: null,
        org_ipf_code: null,
        org_name: null,
        org_state: null,
        primary_uei: null,
      },
      organization_type: { code: null, name: null },
    });
    expect(toAwardRow(row)).toEqual(EMPTY_AWARD_ROW);
  });

  it('reads blank strings as null', () => {
    const row: UpstreamProject = {
      ...IDENTITY,
      activity_code: '',
      agency_code: ' ',
      agency_ic_admin: { abbreviation: '', code: ' ', name: '' },
      award_type: '',
      budget_end: '',
      budget_start: ' ',
      cong_dist: '  ',
      core_project_num: '',
      full_study_section: { name: ' ', srg_code: '' },
      funding_mechanism: '\t',
      multiyear_award_flag: ' ',
      opportunity_number: '',
      organization: {
        dept_type: '',
        org_city: ' ',
        org_country: '',
        org_ipf_code: ' ',
        org_name: '',
        org_state: ' ',
      },
      organization_type: { code: ' ', name: '' },
      project_end_date: ' ',
      project_num: ' ',
      project_start_date: '',
      subproject_id: ' ',
    };
    expect(toAwardRow(row)).toEqual(EMPTY_AWARD_ROW);
  });

  it('keeps zero amounts and a false flag, which are answers and not gaps', () => {
    expect(
      mapped({ award_amount: 0, direct_cost_amt: 0, indirect_cost_amt: 0, is_active: false }),
    ).toMatchObject({ award_amount: 0, direct_cost: 0, indirect_cost: 0, is_active: false });
  });

  it('writes a name with runs of spaces or a break in it on one line', () => {
    expect(
      mapped({
        full_study_section: { name: 'Imaginary  Studies\r\nStudy Section', srg_code: ' IMGN ' },
        organization: { org_name: '  NORTH  LAKEHOLLOW   STATE\u2028UNIVERSITY ' },
      }),
    ).toMatchObject({
      org_name: 'NORTH LAKEHOLLOW STATE UNIVERSITY',
      study_section: 'IMGN',
      study_section_name: 'Imaginary Studies Study Section',
    });
  });

  it.each([
    { source: '2024-02-14T00:00:00', date: '2024-02-14' },
    { source: '2024-02-14T16:17:48', date: '2024-02-14' },
    // The day is cut out, never converted, so no reader's time zone can move it.
    { source: '2024-02-14T23:59:59-08:00', date: '2024-02-14' },
    { source: '2024-02-14', date: '2024-02-14' },
    { source: 'pending', date: null },
    // DuckDB refuses a day that no calendar has, and the whole table with it.
    { source: '2024-13-45T00:00:00', date: null },
    { source: '2023-02-29', date: null },
    { source: '2024-02-29', date: '2024-02-29' },
  ])('cuts the timestamp $source to $date', ({ source, date }) => {
    expect(
      mapped({
        budget_end: source,
        budget_start: source,
        award_notice_date: source,
        date_added: source,
        project_end_date: source,
        project_start_date: source,
      }),
    ).toMatchObject({
      budget_end: date,
      budget_start: date,
      award_notice_date: date,
      date_added: date,
      project_end: date,
      project_start: date,
    });
  });

  it.each([
    { flag: 'Y', isMultiyear: true },
    { flag: 'N', isMultiyear: false },
    { flag: null, isMultiyear: null },
    { flag: undefined, isMultiyear: null },
    { flag: '', isMultiyear: null },
    { flag: 'n/a', isMultiyear: null },
    { flag: 'Yes', isMultiyear: null },
    { flag: '1', isMultiyear: null },
  ])('reads the multi-year flag $flag as $isMultiyear', ({ flag, isMultiyear }) => {
    expect(mapped({ multiyear_award_flag: flag }).is_multiyear).toBe(isMultiyear);
  });

  it.each([
    { flag: 'N', isMultiyear: false, what: 'an award marked N' },
    { flag: null, isMultiyear: null, what: 'an award that is not marked' },
  ])('never takes $what for a multi-year one by its five-year budget period', (example) => {
    expect(
      mapped({
        budget_end: '2030-09-29T00:00:00',
        budget_start: '2025-09-30T00:00:00',
        multiyear_award_flag: example.flag,
      }),
    ).toMatchObject({
      budget_end: '2030-09-29',
      budget_start: '2025-09-30',
      is_multiyear: example.isMultiyear,
    });
  });

  it('never takes the mark off an award for a budget period of one year', () => {
    expect(
      mapped({
        budget_end: '2025-08-31T00:00:00',
        budget_start: '2024-09-01T00:00:00',
        multiyear_award_flag: 'Y',
      }).is_multiyear,
    ).toBe(true);
  });

  it.each([
    { what: 'a code and a name', code: '30', name: 'Independent Hospitals' },
    // The code is never worked out from the name.
    { what: 'a name alone', code: null, name: 'Independent Hospitals' },
    { what: 'a code alone', code: 'FP', name: null },
    // The filter finds rows by these words too, so they are kept as published.
    { what: 'a word for no name', code: null, name: 'Unavailable' },
    { what: 'a word for no name beside a code', code: '10', name: 'N/A' },
    { what: 'a code in no table', code: 'ZZ', name: 'NA' },
  ])('keeps an organization type with $what as it is', ({ code, name }) => {
    expect(mapped({ organization_type: { code, name } })).toMatchObject({
      org_type_code: code,
      org_type_name: name,
    });
  });

  it('keeps a funder that has no name or no amount', () => {
    expect(
      mapped({
        agency_ic_fundings: [
          { abbreviation: 'NCI', code: 'CA', fy: 2024, name: 'NATIONAL CANCER INSTITUTE' },
          { abbreviation: null, code: null, fy: null, name: null, total_cost: 5_000 },
          { abbreviation: 'NIA', code: 'AG', total_cost: 0 },
        ],
      }).funders,
    ).toEqual([
      { ic: 'NCI', ic_code: 'CA', amount: null },
      { ic: null, ic_code: null, amount: 5_000 },
      { ic: 'NIA', ic_code: 'AG', amount: 0 },
    ]);
  });
});

describe('project_key', () => {
  it.each([
    { what: 'an R01', core: 'R01CA900001', num: '5R01CA900001-03', key: 'R01CA900001' },
    { what: 'its supplement', core: 'R01CA900001', num: '3R01CA900001-03S1', key: 'R01CA900001' },
    { what: 'digits in the activity', core: 'UL1TR900004', num: null, key: 'UL1TR900004' },
    {
      what: 'an intramural project',
      core: 'ZIABC900005',
      num: '1ZIABC900005-09',
      key: 'ZIABC900005',
    },
    { what: 'a padded core number', core: ' R01CA900001 ', num: null, key: 'R01CA900001' },
  ])('is the core number for $what', ({ core, num, key }) => {
    expect(mapped({ core_project_num: core, project_num: num }).project_key).toBe(key);
  });

  it.each([
    {
      what: 'a Shape 2 contract',
      core: 'HHSN9990',
      num: '75N99900D00001-0-1',
      key: '75N99900D00001',
    },
    {
      what: 'no core number on a Shape 2 contract',
      core: null,
      num: '75N99900D00001-0-1',
      key: '75N99900D00001',
    },
    {
      what: 'a Shape 1 unprefixed contract',
      core: '27220140000',
      num: '272201400008C-P00018-9999-1',
      key: '272201400008C',
    },
    {
      what: 'a Shape 1 HHSN-prefixed contract',
      core: 'HSN26320120',
      num: 'HHSN263201200031I-01',
      key: '263201200031I',
    },
    {
      what: 'a Shape 1 HHSP task order with a space',
      core: 'HHSP2332015',
      num: 'HHSP233201500059I/ HHSP23337010T',
      key: 'HHSP233201500059I',
    },
    {
      what: 'a FY2007+ 5-digit N contract',
      core: 'N01HC95160-',
      num: 'N01HC95160-16-0-0',
      key: 'N01HC95160',
    },
  ])('is the normalized base contract number for $what', ({ core, key, num }) => {
    expect(mapped({ core_project_num: core, project_num: num }).project_key).toBe(key);
  });

  it.each([
    {
      what: 'a GSA schedule order containing an HHSP substring',
      core: 'GS-10F-0050',
      num: 'GS-10F-0050L/HHSP233201500115G',
    },
    { what: 'an older numeric contract', core: '33-03-0034-', num: '233-03-0034-10' },
    { what: 'five serial digits', core: 'R01CA90001', num: '5R01CA90001-03' },
    { what: 'seven serial digits', core: 'R01CA9000012', num: '5R01CA9000012-03' },
    { what: 'no core number on a non-family contract', core: null, num: '233-03-0034-10' },
  ])('is the full award number for $what', ({ core, num }) => {
    expect(mapped({ core_project_num: core, project_num: num }).project_key).toBe(num);
  });

  it.each([
    { what: 'neither number', core: null },
    { what: 'only a contract core number, which unrelated contracts share', core: 'HHSN9990' },
  ])('is the application id for a row with $what', ({ core }) => {
    const row = mapped({ appl_id: 10_000_042, core_project_num: core, project_num: null });
    expect(row.project_key).toBe('10000042');
  });
});

describe('include_fields', () => {
  it("writes each response field in the source's PascalCase", () => {
    expect(includeFields(['agency_ic_admin', 'cong_dist', 'organization'])).toEqual([
      'AgencyIcAdmin',
      'CongDist',
      'Organization',
    ]);
  });

  it('asks a read that will be totalled for titles, but for no other text and nobody by name', () => {
    expect(AWARD_ROW_FIELDS).toHaveLength(26);
    expect(AWARD_ROW_FIELDS).toEqual(
      expect.arrayContaining([
        'BudgetStart',
        'MultiyearAwardFlag',
        'OrganizationType',
        'ProjectTitle',
      ]),
    );
    for (const field of [
      'AbstractText',
      'PhrText',
      'PrefTerms',
      'PrincipalInvestigators',
      'ProgramOfficers',
      'Terms',
    ]) {
      expect(AWARD_ROW_FIELDS).not.toContain(field);
    }
  });
});

type Promised = readonly [name: string, type: Column['type'], nullable: boolean];

const describeColumns = (columns: readonly Column[]): Promised[] =>
  columns.map(({ name, type, nullable }) => [name, type, nullable]);

describe('staged columns', () => {
  it('promises these for award_years', () => {
    expect(describeColumns(AWARD_YEAR_COLUMNS)).toEqual<Promised[]>([
      ['appl_id', 'INTEGER', false],
      ['project_key', 'VARCHAR', false],
      ['core_project_num', 'VARCHAR', true],
      ['project_num', 'VARCHAR', true],
      ['subproject_id', 'VARCHAR', true],
      ['title', 'VARCHAR', true],
      ['fiscal_year', 'INTEGER', false],
      ['agency_code', 'VARCHAR', true],
      ['administering_ic', 'VARCHAR', true],
      ['administering_ic_code', 'VARCHAR', true],
      ['activity_code', 'VARCHAR', true],
      ['award_type', 'VARCHAR', true],
      ['funding_mechanism', 'VARCHAR', true],
      ['opportunity_number', 'VARCHAR', true],
      ['study_section', 'VARCHAR', true],
      ['study_section_name', 'VARCHAR', true],
      ['org_name', 'VARCHAR', true],
      ['org_ipf_code', 'VARCHAR', true],
      ['org_type_code', 'VARCHAR', true],
      ['org_type_name', 'VARCHAR', true],
      ['org_department', 'VARCHAR', true],
      ['org_city', 'VARCHAR', true],
      ['org_state', 'VARCHAR', true],
      ['org_country', 'VARCHAR', true],
      ['congressional_district', 'VARCHAR', true],
      ['award_amount', 'DOUBLE', true],
      ['direct_cost', 'DOUBLE', true],
      ['indirect_cost', 'DOUBLE', true],
      ['is_multiyear', 'BOOLEAN', true],
      ['is_active', 'BOOLEAN', true],
      ['project_start', 'DATE', true],
      ['project_end', 'DATE', true],
      ['budget_start', 'DATE', true],
      ['budget_end', 'DATE', true],
      ['award_notice_date', 'DATE', true],
      ['date_added', 'DATE', true],
    ]);
  });

  it('promises these for award_year_ics', () => {
    expect(describeColumns(AWARD_YEAR_IC_COLUMNS)).toEqual<Promised[]>([
      // Never null: every row of this table belongs to an award-year.
      ['appl_id', 'INTEGER', false],
      ['funding_ic', 'VARCHAR', true],
      ['funding_ic_code', 'VARCHAR', true],
      ['amount', 'DOUBLE', true],
    ]);
  });

  it('promises these for cohorts and cohort_members, with nothing null', () => {
    expect(describeColumns(COHORT_COLUMNS)).toEqual<Promised[]>([
      ['cohort_id', 'VARCHAR', false],
      ['filters', 'VARCHAR', false],
      ['matched_rows', 'INTEGER', false],
      ['read_rows', 'INTEGER', false],
      ['complete', 'BOOLEAN', false],
    ]);
    expect(describeColumns(COHORT_MEMBER_COLUMNS)).toEqual<Promised[]>([
      ['cohort_id', 'VARCHAR', false],
      ['appl_id', 'INTEGER', false],
    ]);
  });

  it('holds one value per column in a mapped row, and its funders beside them', () => {
    expect(Object.keys(mapped()).sort()).toEqual(
      [...AWARD_YEAR_COLUMNS.map((column) => column.name), 'funders'].sort(),
    );
  });

  it('carries no name, abstract, or term into a row that can be staged', () => {
    const staged = JSON.stringify(toAwardRow(UpstreamProjectSchema.parse(FULL_SOURCE_ROW)));
    for (const narrative of ['Quarrowby', 'Vantorrel', 'summary', 'Molluscs']) {
      expect(staged).not.toContain(narrative);
    }
  });
});

describe('source text decoding in cleanText, personName, and toAwardRow', () => {
  it.each([
    {
      name: 'Symbol Greek alpha/beta/gamma',
      raw: 'IL-1\uf062, TNF\uf061, PPAR\uf067',
      want: 'IL-1β, TNFα, PPARγ',
    },
    { name: 'numeric entity followed by Symbol micro sign', raw: '5&#61549;g', want: '5\u00b5g' },
    {
      name: 'hex entity',
      raw: '&#x3b1;-synuclein and &#X3B2;-amyloid',
      want: 'α-synuclein and β-amyloid',
    },
    {
      name: 'Symbol disambiguations (space, Delta, Omega, micro, fraction)',
      raw: 'a\uf020b \uf044 \uf057 \uf06d 1\uf0a42',
      want: 'a b \u0394 \u03a9 \u00b5 1\u20442',
    },
    {
      name: 'Symbol and Wingdings overrides',
      raw: 'A \uf0e0 B PROSTVAC\uf0d2\uf0e2 \uf0d3\uf0e3 \uf0d4\uf0e4 x\uf0bey \uf0a7 \uf0d8 \uf0fc',
      want: 'A → B PROSTVAC®® ©© ™\u2122 x—y ▪ ➢ ✓',
    },
    {
      name: 'omitted Corporate PUA and other private-use chars become replacement char',
      raw: 'a\uf060b\uf0bdc\uf0e6d\ue000e\u{f0000}f',
      want: 'a\ufffdb\ufffdc\ufffdd\ufffde\ufffdf',
    },
    {
      name: 'XML named entities',
      raw: '&gt;80% &amp; &lt;5% &quot;ok&quot; Werner&apos;s',
      want: '>80% & <5% "ok" Werner\'s',
    },
    {
      name: 'single-pass decode never double-decodes',
      raw: '&amp;lt; &amp;#61549; &amp;amp;',
      want: '&lt; &#61549; &amp;',
    },
    {
      name: 'unknown entities stay untouched',
      raw: 'double KO-ARH1KO&CD38KO; mice',
      want: 'double KO-ARH1KO&CD38KO; mice',
    },
    { name: 'NUL entities and raw NUL bytes are dropped', raw: 'end&#0;&#x0;\u0000', want: 'end' },
    {
      name: 'out-of-range and surrogate numeric references stay untouched without throwing',
      raw: '&#55296; &#57343; &#9999999; &#x110000;',
      want: '&#55296; &#57343; &#9999999; &#x110000;',
    },
    {
      name: 'raw lone surrogates become replacement char',
      raw: 'hi\ud800lo\udfffend',
      want: 'hi\ufffdlo\ufffdend',
    },
    {
      name: 'Windows-1252 C1 bytes map to Unicode and unassigned bytes drop',
      raw: '\x80100 \x91viral mimicry\x92 \x93hi\x94 \x96 \x97\x81\x8d\x8f\x90\x9d',
      want: '€100 ‘viral mimicry’ “hi” – —',
    },
    {
      name: 'U+0085 stays whitespace rather than becoming an ellipsis',
      raw: 'first\u0085second',
      want: 'first second',
    },
    {
      name: 'unknown interior controls mark one gap while whitespace controls collapse',
      raw: 'a\x01\x07\x08\x0e\x1f\x7fb\tc\nd\re\vf\fg',
      want: 'a�b c d e f g',
    },
    {
      name: 'punctuation stored as its low byte',
      raw: '19\x1363% \x1cmice\x14the strain\x1d \x18quoted\x19',
      want: '19–63% “mice—the strain” ‘quoted’',
    },
    {
      name: 'raw and encoded control runs between Unicode letters and digits',
      raw: '\x00α&#0;\x81β 0&#x0;5 1&#19;2 a\x00b &#0;end\x00',
      want: 'α�β 0�5 1–2 a�b end',
    },
    {
      name: 'no extra gap next to spaces, punctuation or already decoded references',
      raw: 'x\x01 y,\x01z &amp;#19; 40\x13\x0160',
      want: 'x y,z &#19; 40–60',
    },
    { name: 'numeric EN SPACE collapses as whitespace', raw: 'a&#8194;b', want: 'a b' },
  ])('decodes $name', ({ raw, want }) => {
    expect(cleanText(raw)).toBe(want);
  });

  it('returns null when decoding leaves only dropped controls or whitespace', () => {
    expect(cleanText('\u0000\x01\x81&#0;\uf020')).toBeNull();
  });

  it('decodes investigator names and staged award_years text columns', () => {
    expect(
      personName({
        first_name: 'Ren\u00e9',
        middle_name: '\x91A\x92',
        last_name: 'O&apos;Neil\u0000',
      }),
    ).toBe("René ‘A’ O'Neil");
    expect(
      mapped({
        organization: { org_name: 'ST. JUDE CHILDREN&apos;S HOSPITAL\u0000' },
        project_title: 'Role of TNF\uf061 &amp; IL-1\uf062 in \x91viral mimicry\x92',
      }),
    ).toMatchObject({
      org_name: "ST. JUDE CHILDREN'S HOSPITAL",
      title: 'Role of TNFα & IL-1β in ‘viral mimicry’',
    });
  });

  it('scales linearly with input length across entities, private-use runs, and line breaks', () => {
    const sizes = [5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 320_000] as const;
    const shapes: { build: (n: number) => string; name: string; run: (value: string) => void }[] = [
      {
        name: 'repeated ampersands',
        build: (n) => '&'.repeat(n),
        run: (value) => {
          cleanText(value);
        },
      },
      {
        name: 'repeated numeric-reference starts',
        build: (n) => '&#'.repeat(n / 2),
        run: (value) => {
          cleanText(value);
        },
      },
      {
        name: 'unclosed reference text',
        build: (n) => `&${'a'.repeat(n - 1)}`,
        run: (value) => {
          cleanText(value);
        },
      },
      {
        name: 'private-use runs',
        build: (n) => '\uf061\uf062\ue000'.repeat(Math.ceil(n / 3)).slice(0, n),
        run: (value) => {
          cleanText(value);
        },
      },
      {
        name: 'unknown controls without a following letter',
        build: (n) => `a${'\0'.repeat(n)}.`,
        run: cleanText,
      },
      {
        name: 'unknown controls inside repeated ranges',
        build: (n) => '1\x012 '.repeat(n / 4),
        run: cleanText,
      },
      {
        name: 'section markers before a line break',
        build: (n) => `${'§1 x'.repeat(Math.floor(n / 4))}\ny`,
        run: (value) => {
          cleanText(value);
          toProjectRecord({ appl_id: 1, fiscal_year: 2024, abstract_text: value });
        },
      },
      {
        name: 'blank CRLF lines',
        build: (n) => '  \r\n'.repeat(Math.floor(n / 4)),
        run: (value) => {
          cleanText(value);
          toProjectRecord({ appl_id: 1, fiscal_year: 2024, abstract_text: value });
        },
      },
    ];

    const measure = (run: (value: string) => void, input: string, size: number): number => {
      const repeats = size <= 20_000 ? 5 : 3;
      const inner = Math.max(1, Math.floor(40_000 / size));
      let best = Number.POSITIVE_INFINITY;
      for (let r = 0; r < repeats; r++) {
        const cpuMs = cpuStopwatch();
        for (let i = 0; i < inner; i++) run(input);
        const perCall = cpuMs() / inner;
        if (perCall < best) best = perCall;
      }
      return best;
    };

    // Warm up JIT before sampling.
    for (const { build, run } of shapes) {
      run(build(1_000));
      run('a'.repeat(1_000));
    }

    for (const { build, name, run } of shapes) {
      const times = sizes.map((size) => {
        const baseline = measure(run, 'a'.repeat(size), size);
        const candidate = measure(run, build(size), size);
        expect(candidate, `${name} CPU ms at ${size}`).toBeLessThan(500);
        return { baseline, candidate, size };
      });
      const first = times[0]!;
      const last = times.at(-1)!;
      const spanRatio = last.candidate / Math.max(first.candidate, 1e-3);
      const baselineSpanRatio = last.baseline / Math.max(first.baseline, 1e-3);
      expect(spanRatio, `${name} full-span ratio`).toBeLessThan(256);
      expect(baselineSpanRatio, `${name} baseline span ratio`).toBeLessThan(256);
    }
  }, 0);
});
