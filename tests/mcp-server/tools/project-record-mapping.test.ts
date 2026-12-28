/**
 * @fileoverview How one NIH row becomes a project row and a full record, and which fields each has to ask for.
 * @module tests/mcp-server/tools/project-record-mapping.test
 */

import { describe, expect, it } from 'vitest';
import {
  OPTIONAL_ROW_FIELDS,
  PROJECT_RECORD_FIELDS,
  PROJECT_ROW_FIELDS,
  type ProjectRecord,
  type ProjectRow,
  projectRecordSchema,
  projectRowSchema,
  renderProjectRecord,
  toProjectRecord,
  toProjectRow,
} from '@/mcp-server/tools/project-record.js';
import { UpstreamProjectSchema } from '@/services/reporter/reporter-schemas.js';
import type { UpstreamProject } from '@/services/reporter/types.js';
import { FULL_RECORD, FULL_SOURCE_ROW } from '../../fixtures/full-project.js';
import { asRequested, upstreamRow } from '../../helpers/award-rows.js';
import { readBack } from '../../helpers/markdown.js';

const FULL_UPSTREAM = UpstreamProjectSchema.parse(FULL_SOURCE_ROW);

/** A record for a row that says nothing beyond which award-year it is. */
const EMPTY_RECORD: ProjectRecord = {
  appl_id: 10_990_078,
  project_num: null,
  core_project_num: null,
  subproject_id: null,
  fiscal_year: 1990,
  title: null,
  investigators: null,
  organization: null,
  agency_code: null,
  administering_ic: null,
  activity_code: null,
  award_type: null,
  funding_mechanism: null,
  award_amount: null,
  is_multiyear: null,
  is_active: null,
  project_start: null,
  project_end: null,
  budget_start: null,
  budget_end: null,
  opportunity_number: null,
  study_section: null,
  url: null,
  abstract: null,
  spending_categories: null,
  program_officers: null,
  public_health_relevance: null,
  preferred_terms: null,
  direct_cost: null,
  indirect_cost: null,
  funding_ics: null,
  award_notice_date: null,
  congressional_district: null,
  assistance_listing: null,
  date_added: null,
};

const IDENTITY = { appl_id: 10_990_078, fiscal_year: 1990 };

const recordOf = (overrides: Partial<UpstreamProject>) => toProjectRecord(upstreamRow(overrides));

/** The part of a full record that a search row has. */
const {
  public_health_relevance: _relevance,
  preferred_terms: _terms,
  direct_cost: _direct,
  indirect_cost: _indirect,
  funding_ics: _funders,
  congressional_district: _district,
  assistance_listing: _listing,
  ...FULL_PROJECT_ROW
} = FULL_RECORD;

describe('a full row', () => {
  it('preserves ranges in source prose in both output forms', () => {
    const record = recordOf({
      abstract_text: '19\x1363% of individuals',
      phr_text: 'meets 1&#x13;2 times per month',
    });
    expect(record.abstract).toBe('19–63% of individuals');
    expect(record.public_health_relevance).toBe('meets 1–2 times per month');
    const text = readBack(renderProjectRecord(record).join('\n'));
    expect(text).toContain('> 19–63% of individuals');
    expect(text).toContain('> meets 1–2 times per month');
  });

  it('names RePORTER as the source across search and record schemas', () => {
    for (const field of [
      projectRowSchema.shape.abstract,
      projectRecordSchema.shape.abstract,
      projectRecordSchema.shape.public_health_relevance,
    ]) {
      expect(field.description).toContain('RePORTER');
      expect(field.description).not.toMatch(/applicant/i);
    }
  });

  it('maps to every field', () => {
    expect(toProjectRecord(FULL_UPSTREAM)).toEqual(FULL_RECORD);
    expect(toProjectRow(FULL_UPSTREAM)).toEqual(FULL_PROJECT_ROW);
  });

  it('is what the schemas describe', () => {
    expect(projectRecordSchema.parse(FULL_RECORD)).toEqual(FULL_RECORD);
    expect(projectRowSchema.parse(FULL_PROJECT_ROW)).toEqual(FULL_PROJECT_ROW);
  });
});

describe('an empty row', () => {
  it('maps to nulls when the source left everything out', () => {
    expect(toProjectRecord(IDENTITY)).toEqual(EMPTY_RECORD);
  });

  it('maps to nulls when the source sent nulls and objects of nulls', () => {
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
    expect(toProjectRecord(row)).toEqual(EMPTY_RECORD);
  });

  it('maps to nulls when the source sent blanks', () => {
    expect(
      toProjectRecord({
        ...IDENTITY,
        abstract_text: ' \r\n \r\n',
        agency_ic_admin: { abbreviation: ' ', code: '', name: ' ' },
        award_notice_date: '',
        budget_start: ' ',
        cfda_code: ' ',
        cong_dist: '',
        date_added: '',
        full_study_section: { name: '', srg_code: ' ' },
        multiyear_award_flag: ' ',
        organization: { org_city: ' ', org_name: '', primary_uei: ' ' },
        organization_type: { code: '', name: ' ' },
        phr_text: '\u2028',
        pref_terms: ' ',
        project_detail_url: ' ',
        project_title: '',
      }),
    ).toEqual(EMPTY_RECORD);
  });

  it('is what the schemas describe', () => {
    expect(projectRecordSchema.parse(EMPTY_RECORD)).toEqual(EMPTY_RECORD);
  });

  it('is null in every field but the id and the year, and nothing may be left out', () => {
    const nullable = Object.keys(FULL_RECORD).filter(
      (field) => projectRecordSchema.safeParse({ ...FULL_RECORD, [field]: null }).success,
    );
    expect(Object.keys(FULL_RECORD).filter((field) => !nullable.includes(field))).toEqual([
      'appl_id',
      'fiscal_year',
    ]);
    for (const field of Object.keys(FULL_RECORD)) {
      const partial = Object.fromEntries(
        Object.entries(FULL_RECORD).filter(([name]) => name !== field),
      );
      expect(projectRecordSchema.safeParse(partial).success, field).toBe(false);
    }
  });
});

describe('a list with nothing in it', () => {
  it.each([
    ['investigators', { principal_investigators: [] }],
    ['program_officers', { program_officers: [] }],
    ['spending_categories', { spending_categories: [], spending_categories_desc: '' }],
    ['funding_ics', { agency_ic_fundings: [] }],
    ['preferred_terms', { pref_terms: ' ; ;' }],
  ] as const satisfies [keyof ProjectRecord, Partial<UpstreamProject>][])(
    'is null, as the description of %s says',
    (field, source) => {
      expect(recordOf(source)[field]).toBeNull();
    },
  );
});

describe('requested fields', () => {
  const ON_REQUEST = { abstract: null, program_officers: null, spending_categories: null };

  it('cover a full record', () => {
    expect(toProjectRecord(asRequested(FULL_UPSTREAM, PROJECT_RECORD_FIELDS))).toEqual(FULL_RECORD);
  });

  it('cover a search row but for the three parts it returns on request', () => {
    expect(toProjectRow(asRequested(FULL_UPSTREAM, PROJECT_ROW_FIELDS))).toEqual({
      ...FULL_PROJECT_ROW,
      ...ON_REQUEST,
    });
  });

  it.each(['abstract', 'program_officers', 'spending_categories'] as const)(
    'fill %s alone when a search asks for it',
    (part) => {
      const fields = [...PROJECT_ROW_FIELDS, ...OPTIONAL_ROW_FIELDS[part]];
      expect(toProjectRow(asRequested(FULL_UPSTREAM, fields))).toEqual({
        ...FULL_PROJECT_ROW,
        ...ON_REQUEST,
        [part]: FULL_PROJECT_ROW[part],
      });
    },
  );

  it('name nothing twice, and never the 30 KB of terms', () => {
    expect(new Set(PROJECT_RECORD_FIELDS).size).toBe(PROJECT_RECORD_FIELDS.length);
    expect(PROJECT_RECORD_FIELDS).not.toContain('Terms');
    expect(PROJECT_RECORD_FIELDS).toContain('PrefTerms');
  });
});

describe('names', () => {
  const investigators = (...people: NonNullable<UpstreamProject['principal_investigators']>) =>
    recordOf({ principal_investigators: people }).investigators;

  it('join first, middle, and last with single spaces, whichever are there', () => {
    expect(
      investigators(
        { first_name: 'Odalys', last_name: 'Quarrowby', middle_name: 'Brindle' },
        { first_name: 'Teofil', last_name: 'Umberlisk', middle_name: '' },
        { first_name: ' Maelo ', last_name: 'van  der Ostrowhip', middle_name: ' ' },
        { first_name: null, last_name: 'Vantorrel', middle_name: null },
      )?.map((person) => person.name),
    ).toEqual([
      'Odalys Brindle Quarrowby',
      'Teofil Umberlisk',
      'Maelo van der Ostrowhip',
      'Vantorrel',
    ]);
  });

  it('keep a person the source says nothing about, with nulls', () => {
    expect(investigators({ first_name: null, last_name: '', middle_name: null })).toEqual([
      { is_contact: null, name: null, profile_id: null },
    ]);
    expect(recordOf({ program_officers: [{ first_name: null }] }).program_officers).toEqual([
      { name: null },
    ]);
  });
});

describe('partly filled parts', () => {
  it('stay when any one value is there', () => {
    const record = recordOf({
      agency_ic_admin: { abbreviation: null, code: null, name: 'An  Unlisted Center' },
      full_study_section: { name: 'Tidal Studies', srg_code: null },
      organization: { org_name: null, primary_uei: 'ZZTESTUEI077' },
      organization_type: { code: null, name: 'N/A' },
    });
    expect(record.administering_ic).toEqual({
      abbreviation: null,
      code: null,
      name: 'An Unlisted Center',
    });
    expect(record.study_section).toEqual({ code: null, name: 'Tidal Studies' });
    expect(record.organization).toEqual({
      city: null,
      country: null,
      department: null,
      ipf_code: null,
      name: null,
      state: null,
      type_code: null,
      type_name: 'N/A',
      uei: 'ZZTESTUEI077',
    });
  });

  it.each([
    ['nothing in it', { org_name: null }],
    ['blanks in it', { org_city: ' ', org_name: '' }],
    ['nothing at all', null],
  ])('are no organization when the source gives a type to one with %s', (_what, organization) => {
    const organization_type = { code: null, name: 'Unavailable' };
    expect(recordOf({ organization, organization_type }).organization).toBeNull();
  });

  it('keep a funder with no amount', () => {
    expect(
      recordOf({ agency_ic_fundings: [{ abbreviation: 'NCI', fy: null, total_cost: null }] })
        .funding_ics,
    ).toEqual([{ abbreviation: 'NCI', fiscal_year: null, name: null, total_cost: null }]);
  });
});

describe('an organization', () => {
  it.each([
    { code: '10', name: 'SCHOOLS OF MEDICINE' },
    { code: null, name: 'Independent Hospitals' },
    { code: 'NP', name: null },
    { code: null, name: null },
    { code: '10', name: 'Unavailable' },
  ])('has the type code $code and the type name $name as published', ({ code, name }) => {
    const { organization } = recordOf({ organization_type: { code, name } });
    expect(organization).toMatchObject({
      ipf_code: '9900001',
      name: 'NORTH LAKEHOLLOW STATE UNIVERSITY',
      type_code: code,
      type_name: name,
    });
  });

  it('has no type when the source sends none', () => {
    expect(recordOf({ organization_type: null }).organization).toMatchObject({
      type_code: null,
      type_name: null,
    });
  });

  it('does not say whether its type was typed in, which RePORTER marks on ordinary types too', () => {
    const { organization } = toProjectRecord(FULL_UPSTREAM);
    expect(Object.keys(organization ?? {})).toEqual([
      'name',
      'department',
      'city',
      'state',
      'country',
      'ipf_code',
      'type_code',
      'type_name',
      'uei',
    ]);
  });
});

describe('a multi-year award', () => {
  it.each([
    { flag: 'Y', isMultiyear: true },
    { flag: 'N', isMultiyear: false },
    { flag: null, isMultiyear: null },
  ])('marked $flag has is_multiyear $isMultiyear and the period it pays for', (example) => {
    expect(
      recordOf({
        budget_end: '2030-09-29T00:00:00',
        budget_start: '2026-09-30T00:00:00',
        multiyear_award_flag: example.flag,
      }),
    ).toMatchObject({
      budget_end: '2030-09-29',
      budget_start: '2026-09-30',
      is_multiyear: example.isMultiyear,
    });
  });
});

describe('dates', () => {
  it('lose their time of day', () => {
    expect(
      recordOf({
        award_notice_date: '2024-02-14T00:00:00',
        budget_start: '2023-12-01T23:59:59Z',
        date_added: '2024-02-17T16:17:48',
      }),
    ).toMatchObject({
      award_notice_date: '2024-02-14',
      budget_start: '2023-12-01',
      date_added: '2024-02-17',
    });
  });
});

describe('preferred terms', () => {
  it('are split on semicolons, without the empty parts', () => {
    expect(
      recordOf({ pref_terms: ';Affect; Biological  Models;; ;Testing;' }).preferred_terms,
    ).toEqual(['Affect', 'Biological Models', 'Testing']);
  });

  it('can be a single one', () => {
    expect(recordOf({ pref_terms: 'Affect' }).preferred_terms).toEqual(['Affect']);
  });
});

describe('spending categories', () => {
  const categoriesOf = (ids: number[] | null, names: string | null) =>
    recordOf({ spending_categories: ids, spending_categories_desc: names }).spending_categories;

  it('take the bundled name over the one on the row', () => {
    expect(categoriesOf([132, 276], 'Cancer (all kinds); Genetics')).toEqual([
      { id: 132, name: 'Cancer' },
      { id: 276, name: 'Genetics' },
    ]);
  });

  it('take the name on the row for an id the table does not know', () => {
    expect(categoriesOf([132, 31_999], 'Cancer; Tidal  Memory')).toEqual([
      { id: 132, name: 'Cancer' },
      { id: 31_999, name: 'Tidal Memory' },
    ]);
  });

  it.each([
    { what: 'fewer names than ids', names: 'Tidal Memory' },
    // One of these names holds the separator itself, so no position can be trusted.
    { what: 'more names than ids', names: 'Cancer; Tides; Currents' },
    { what: 'no names', names: null },
  ])('leave an unknown id unnamed when the row has $what', ({ names }) => {
    expect(categoriesOf([132, 31_999], names)).toEqual([
      { id: 132, name: 'Cancer' },
      { id: 31_999, name: null },
    ]);
  });

  it('are null without ids, even beside names', () => {
    expect(categoriesOf(null, 'Cancer')).toBeNull();
  });
});

describe('abstracts and relevance statements', () => {
  const PADDED =
    'DESCRIPTION (provided by applicant):   Invented   molluscs      \r\nremember the tide.               \r\n\r\n   \r\n\r\nAim 1:\tAsk them.   \r\n';
  const CLEAN =
    'DESCRIPTION (provided by applicant): Invented molluscs\nremember the tide.\n\nAim 1: Ask them.';

  it('lose the padding of their lines and keep lines and paragraphs', () => {
    const record = recordOf({ abstract_text: PADDED, phr_text: PADDED });
    expect(record.abstract).toBe(CLEAN);
    expect(record.public_health_relevance).toBe(CLEAN);
  });

  it('are otherwise whole, however long', () => {
    const long = Array.from({ length: 2_000 }, (_, index) => `Sentence ${index}.`).join(' ');
    expect(recordOf({ abstract_text: long }).abstract).toBe(long);
  });

  it('decodes Symbol PUA, entities, Windows-1252 C1 bytes, and NUL across abstract, phr, and preferred_terms', () => {
    const cases: {
      applId: number;
      field: 'abstract_text' | 'phr_text';
      raw: string;
      want: string;
    }[] = [
      {
        applId: 10_773_089,
        field: 'abstract_text',
        raw: 'responses (e.g. IL-1\uf062, TNF\uf061) to LPS',
        want: 'responses (e.g. IL-1β, TNFα) to LPS',
      },
      {
        applId: 9_879_925,
        field: 'abstract_text',
        raw: '\uf061-linolenic acid inhibits PPAR\uf067 activity',
        want: 'α-linolenic acid inhibits PPARγ activity',
      },
      {
        applId: 11_129_886,
        field: 'abstract_text',
        raw: 'controls \uf062-cell insulin secretion',
        want: 'controls β-cell insulin secretion',
      },
      {
        applId: 11_129_886,
        field: 'phr_text',
        raw: 'role of the clock in \uf062-cell insulin secretion',
        want: 'role of the clock in β-cell insulin secretion',
      },
      {
        applId: 8_553_847,
        field: 'abstract_text',
        raw: 'ACTH injection (5&#61549;g, ip)',
        want: 'ACTH injection (5\u00b5g, ip)',
      },
      {
        applId: 7_835_565,
        field: 'abstract_text',
        raw: 'metabolism and biology.  \r\n    \r\n\r\n\u0000',
        want: 'metabolism and biology.',
      },
      {
        applId: 9_237_879,
        field: 'abstract_text',
        raw: 'V3A (egocentric) \uf0e0 CIP \uf0e0 VPS',
        want: 'V3A (egocentric) → CIP → VPS',
      },
      {
        applId: 10_207_321,
        field: 'abstract_text',
        raw: 'trial of PROSTVAC\uf0d2 in patients',
        want: 'trial of PROSTVAC® in patients',
      },
      {
        applId: 9_153_773,
        field: 'abstract_text',
        raw: '&gt;80% inhibition and &lt;5% cell toxicity',
        want: '>80% inhibition and <5% cell toxicity',
      },
      {
        applId: 11_403_014,
        field: 'abstract_text',
        raw: 'via \x91viral mimicry\x92, wherein',
        want: 'via ‘viral mimicry’, wherein',
      },
    ];
    for (const { applId, field, raw, want } of cases) {
      const record = recordOf({ appl_id: applId, [field]: raw });
      const mapped = field === 'abstract_text' ? record.abstract : record.public_health_relevance;
      expect(mapped, String(applId)).toBe(want);
      expect(readBack(renderProjectRecord(record).join('\n')), String(applId)).toContain(want);
    }
  });

  it('decodes &#8232; before splitting prose lines and keeps unknown entities like &CD38KO; intact', () => {
    const record = recordOf({
      abstract_text:
        'rapid lymphocyte recovery.&#8232;\r\n\r\n2. Long term follow-up: double KO-ARH1KO&CD38KO; mice.\u0085Next line.',
    });
    expect(record.abstract).toBe(
      'rapid lymphocyte recovery.\n\n2. Long term follow-up: double KO-ARH1KO&CD38KO; mice.\nNext line.',
    );
  });

  it('decodes &apos; and numeric references in pref_terms before splitting on semicolons', () => {
    const record = recordOf({
      appl_id: 6_952_401,
      pref_terms: 'DNA damage;Werner&apos;s syndrome;aging;5&#61549;g dose;&amp;lt;tag',
    });
    expect(record.preferred_terms).toEqual([
      'DNA damage',
      "Werner's syndrome",
      'aging',
      '5\u00b5g dose',
      '&lt',
      'tag',
    ]);
    expect(readBack(renderProjectRecord(record).join('\n'))).toContain("Werner's syndrome");
  });
});

describe('a search row', () => {
  it('has the fields the tool promises and no others', () => {
    const row: ProjectRow = toProjectRow(FULL_UPSTREAM);
    expect(Object.keys(row).sort()).toEqual([
      'abstract',
      'activity_code',
      'administering_ic',
      'agency_code',
      'appl_id',
      'award_amount',
      'award_notice_date',
      'award_type',
      'budget_end',
      'budget_start',
      'core_project_num',
      'date_added',
      'fiscal_year',
      'funding_mechanism',
      'investigators',
      'is_active',
      'is_multiyear',
      'opportunity_number',
      'organization',
      'program_officers',
      'project_end',
      'project_num',
      'project_start',
      'spending_categories',
      'study_section',
      'subproject_id',
      'title',
      'url',
    ]);
  });
});
