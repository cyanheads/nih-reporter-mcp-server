/**
 * @fileoverview What a search sends to NIH: each filter as the criterion it stands for, the sort, the fields,
 * and the code checks that come first, with every filter in effect reported back.
 * @module tests/mcp-server/tools/definitions/search-projects-request.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { FULL_RECORD, FULL_SOURCE_ROW } from '../../../fixtures/full-project.js';
import { contractYear, grantYear, person } from '../../../fixtures/lookup-rows.js';
import { projectRow, projectRows } from '../../../fixtures/source-rows.js';
import { settle, useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import { failureOf, type SearchAnswer, search, TOOLS } from '../../../helpers/lookup-tools.js';
import { serve } from '../../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

type Input = Parameters<typeof search>[0];

const lastBody = () => nih.requests.at(-1)?.body;

/** `applied_filters` as an object, so that no test depends on the order they are listed in. */
const applied = ({ applied_filters }: SearchAnswer) =>
  Object.fromEntries(applied_filters.map(({ filter, values }) => [filter, values]));

const ALL_TEXT = 'projecttitle,abstracttext,terms';

describe('each filter', () => {
  it.each<{ criteria: Record<string, unknown>; input: Input }>([
    {
      input: { text: 'tidal memory' },
      criteria: {
        advanced_text_search: {
          operator: 'and',
          search_field: ALL_TEXT,
          search_text: 'tidal memory',
        },
        use_relevance: true,
      },
    },
    {
      input: {
        text: '(tide OR moon) AND NOT sun',
        text_operator: 'advanced',
        text_fields: ['title'],
      },
      criteria: {
        advanced_text_search: {
          operator: 'advanced',
          search_field: 'projecttitle',
          search_text: '(tide OR moon) AND NOT sun',
        },
        use_relevance: true,
      },
    },
    { input: { fiscal_years: [2023, 2024] }, criteria: { fiscal_years: [2023, 2024] } },
    { input: { active_only: true }, criteria: { include_active_projects: true } },
    { input: { agencies: ['NCI'] }, criteria: { agencies: ['NCI'] } },
    {
      input: { agencies: ['NCI'], agency_role: 'funding' },
      criteria: { agencies: ['NCI'], is_agency_admin: false, is_agency_funding: true },
    },
    { input: { activity_codes: ['R01'] }, criteria: { activity_codes: ['R01'] } },
    { input: { award_types: ['4'] }, criteria: { award_types: ['4'] } },
    { input: { funding_mechanisms: ['RC'] }, criteria: { funding_mechanism: ['RC'] } },
    {
      input: { spending_categories: ['132', '276'], match_all_categories: true },
      criteria: { spending_categories: { match_all: true, values: [132, 276] } },
    },
    { input: { project_nums: ['5R01CA900001-03'] }, criteria: { project_nums: ['R01CA900001'] } },
    { input: { org_names: ['LAKEHOLLOW'] }, criteria: { org_names: ['LAKEHOLLOW'] } },
    {
      input: { org_names: ['NORTH LAKEHOLLOW STATE UNIVERSITY'], org_match: 'exact' },
      criteria: {
        org_names_exact_match: [
          'NORTH LAKEHOLLOW STATE UNIVERSITY',
          'NORTH  LAKEHOLLOW STATE UNIVERSITY',
          'NORTH LAKEHOLLOW  STATE UNIVERSITY',
          'NORTH LAKEHOLLOW STATE  UNIVERSITY',
          'NORTH LAKEHOLLOW STATE UNIVERSITY ',
        ],
      },
    },
    { input: { org_states: ['mn'] }, criteria: { org_states: ['MN'] } },
    { input: { org_countries: ['United States'] }, criteria: { org_countries: ['UNITED STATES'] } },
    { input: { organization_types: ['10'] }, criteria: { organization_type: ['10'] } },
    { input: { departments: ['biochemistry'] }, criteria: { dept_types: ['BIOCHEMISTRY'] } },
    {
      input: { opportunity_numbers: ['PAR-00-001'] },
      criteria: { opportunity_numbers: ['PAR-00-001'] },
    },
    {
      input: { award_amount_min: 250_000 },
      criteria: { award_amount_range: { min_amount: 250_000, max_amount: 2_147_483_647 } },
    },
    {
      input: { award_amount_max: 500_000 },
      criteria: { award_amount_range: { min_amount: 0, max_amount: 500_000 } },
    },
    {
      input: {
        date_filters: [
          { field: 'project_end', from: '2026-12-21' },
          { field: 'award_notice', to: '2024-09-30' },
        ],
      },
      criteria: {
        project_end_date: { from_date: '2026-12-21', to_date: '' },
        award_notice_date: { from_date: '', to_date: '2024-09-30T23:59:59.999' },
      },
    },
    {
      input: { pi_name: 'Marrowby, Quillon J' },
      criteria: {
        pi_names: [{ last_name: 'Marrowby', first_name: 'Quillon', middle_name: 'J' }],
      },
    },
    {
      input: { pi_name: 'Quillon Marrowby' },
      criteria: { pi_names: [{ any_name: 'Quillon Marrowby' }] },
    },
    { input: { pi_name: 'Marrowby' }, criteria: { pi_names: [{ last_name: 'Marrowby' }] } },
    {
      input: { pi_profile_ids: [99_000_001, 99_000_002] },
      criteria: { pi_profile_ids: [99_000_001, 99_000_002] },
    },
  ])('$input is sent as $criteria', async ({ criteria, input }) => {
    nih.projects([projectRow()]);
    await search(input);
    expect(nih.requests).toHaveLength(1);
    expect(lastBody()?.criteria).toEqual({ ...criteria, exclude_subprojects: true });
  });

  it('is sent beside every other in one request', async () => {
    nih.projects([projectRow()]);
    await search({
      agencies: ['NCI'],
      award_amount_min: 1,
      fiscal_years: [2024],
      include_subprojects: true,
      org_states: ['MN'],
      pi_name: 'Marrowby',
      pi_profile_ids: [99_000_001],
      text: 'rows',
    });
    expect(lastBody()?.criteria).toEqual({
      advanced_text_search: { operator: 'and', search_field: ALL_TEXT, search_text: 'rows' },
      agencies: ['NCI'],
      award_amount_range: { min_amount: 1, max_amount: 2_147_483_647 },
      exclude_subprojects: false,
      fiscal_years: [2024],
      org_states: ['MN'],
      pi_names: [{ last_name: 'Marrowby' }],
      pi_profile_ids: [99_000_001],
      use_relevance: true,
    });
  });

  it.each(['ics', 'institutes'])('agencies can also be called %s', async (alias) => {
    nih.projects([projectRow()]);
    const result = await settle(runToolContract(TOOLS.search, { [alias]: ['NCI'] } as never));
    expect(result.isError).not.toBe(true);
    expect(lastBody()?.criteria).toEqual({ agencies: ['NCI'], exclude_subprojects: true });
  });

  it('left blank by a form is no filter at all', async () => {
    const { data } = await failureOf(TOOLS.search, {
      agencies: [''],
      org_names: [],
      pi_name: ' ',
      sort: '' as 'appl_id',
      text: '',
    });
    expect(data.reason).toBe('no_filters');
    expect(nih.requests).toHaveLength(0);
  });
});

describe('pi_name as papers and CVs write it', () => {
  it.each<{ criteria: Record<string, string>[]; notice: string; pi_name: string }>([
    {
      pi_name: 'Marrowby QT',
      criteria: [
        { last_name: 'Marrowby', first_name: 'Q' },
        { last_name: 'QT', first_name: 'Marrowby' },
        { last_name: 'QT', middle_name: 'Marrowby' },
      ],
      notice:
        '"QT" was read as a name and as initials. For the initials RePORTER was asked for the last name "Marrowby" and a first name with Q in it, but not for the T, which nihreporter_get_pi_portfolio checks. If it is only a name, write it as "Qt".',
    },
    {
      pi_name: 'SMITH, JO',
      criteria: [
        { last_name: 'SMITH', first_name: 'JO' },
        { last_name: 'SMITH', first_name: 'J', middle_name: 'O' },
      ],
      notice:
        '"JO" was read as a name and as initials. For the initials RePORTER was asked for the last name "SMITH", a first name with J in it, and a middle name with O in it. People with no middle name on file can be missed. Mixed case settles it: "Doudna JA" is initials, and "Li, Bo" is a name.',
    },
    {
      pi_name: 'Dr. Quillon Marrowby',
      criteria: [{ any_name: 'Quillon Marrowby' }],
      notice: '"Dr." was left out, so the name searched was "Quillon Marrowby".',
    },
    {
      pi_name: 'Quillon Marrowby, PhD',
      criteria: [{ any_name: 'Quillon Marrowby' }],
      notice: '"PhD" was left out, so the name searched was "Quillon Marrowby".',
    },
    {
      pi_name: 'Marrowby, Quillon, Jr',
      criteria: [{ last_name: 'Marrowby', first_name: 'Quillon' }],
      notice: '"Jr" was left out, so the name searched was "Marrowby, Quillon".',
    },
  ])('sends every reading of "$pi_name" at once and says so', async (expected) => {
    nih.projects([projectRow()]);
    const answer = await search({ pi_name: expected.pi_name, org_names: ['LAKEHOLLOW'] });
    expect(nih.requests).toHaveLength(1);
    expect(lastBody()?.criteria).toEqual({
      exclude_subprojects: true,
      org_names: ['LAKEHOLLOW'],
      pi_names: expected.criteria,
    });
    expect(answer.notice).toBe(expected.notice);
    expect(answer.text).toContain(expected.notice);
    // What was asked for stays visible beside what was made of it.
    expect(applied(answer).pi_name).toEqual([expected.pi_name]);
  });

  it.each(['Cijiang HE', 'HE Cijiang'])(
    'finds a middle-name investigator for "%s" in the same pi_names request',
    async (pi_name) => {
      serve(nih, {
        projects: [
          grantYear(11_428_811, 'I01BX006837', 2027, {
            principal_investigators: [person('John', 'He', 7_529_577, { middle: 'Cijiang' })],
            project_num: '5I01BX006837-03',
          }),
        ],
      });
      const answer = await search({ pi_name });
      expect(nih.requests).toHaveLength(1);
      expect(lastBody()?.criteria.pi_names).toEqual([
        { last_name: 'Cijiang', first_name: 'H' },
        { last_name: 'HE', first_name: 'Cijiang' },
        { last_name: 'HE', middle_name: 'Cijiang' },
      ]);
      expect(answer.total).toBe(1);
      expect(answer.projects[0]).toMatchObject({
        appl_id: 11_428_811,
        project_num: '5I01BX006837-03',
      });
      expect(answer.notice).toContain('"HE" was read as a name and as initials.');
      expect(answer.text).toContain('John Cijiang He');
      expect(answer.text).toContain('5I01BX006837-03');
    },
  );

  it('adds to the advice on a name that finds nothing', async () => {
    nih.projects([]);
    const { notice } = await search({ pi_name: 'Quillon Marrowby, PhD' });
    expect(notice).toBe(
      'No award-years matched that name. Try the last name alone, or nihreporter_get_pi_portfolio to list candidates. "PhD" was left out, so the name searched was "Quillon Marrowby".',
    );

    const missing = await search({ pi_name: 'Cijiang HE' });
    expect(missing.total).toBe(0);
    expect(missing.projects).toEqual([]);
    expect(missing.notice).toContain('No award-years matched that name.');
    expect(missing.notice).toContain('"HE" was read as a name and as initials.');
    expect(missing.text).toContain('"HE" was read as a name and as initials.');
  });

  it.each([
    'Marrowby',
    'Marrowby Q',
    'Q. Marrowby',
    'Marrowby, Quillon T.',
    'Marrow-Fenn, Adolfo',
    'Marrow Fenn, Adolfo',
    'JOHN LEE',
    'He C',
    'Li X',
    'Lin Yi Ma',
  ])('says nothing about "%s"', async (pi_name) => {
    nih.projects([projectRow()]);
    expect((await search({ pi_name })).notice).toBeUndefined();
  });
});

describe('an investigator alone', () => {
  it.each<Input>([{ pi_name: 'Marrowby' }, { pi_profile_ids: [99_000_001] }])(
    'is filter enough: %j',
    async (input) => {
      nih.projects([projectRow()]);
      expect((await search(input)).total).toBe(1);
    },
  );

  it.each<Input>([
    { include_subprojects: true },
    { include: ['abstract'], limit: 5 },
    { offset: 3 },
  ])('is needed, for %j filters nothing', async (input) => {
    const { data } = await failureOf(TOOLS.search, input);
    expect(data.reason).toBe('no_filters');
    expect(nih.requests).toHaveLength(0);
  });
});

describe('sort', () => {
  it('defaults to relevance with text, which is a criterion and not a field', async () => {
    nih.projects(projectRows(2));
    const { sort, sort_order, strict_order } = await search({ text: 'rows' });
    expect({ sort, sort_order, strict_order }).toEqual({
      sort: 'relevance',
      sort_order: 'desc',
      strict_order: false,
    });
    expect(lastBody()).not.toHaveProperty('sort_field');
    expect(lastBody()?.criteria.use_relevance).toBe(true);
  });

  it('defaults to the newest appl_id without text', async () => {
    nih.projects(projectRows(2));
    const { projects, sort, sort_order, strict_order } = await search({ fiscal_years: [2024] });
    expect({ sort, sort_order, strict_order }).toEqual({
      sort: 'appl_id',
      sort_order: 'desc',
      strict_order: true,
    });
    expect(lastBody()).toMatchObject({ sort_field: 'appl_id', sort_order: 'desc' });
    expect(lastBody()?.criteria).not.toHaveProperty('use_relevance');
    expect(projects.map(({ appl_id }) => appl_id)).toEqual([10_000_002, 10_000_001]);
  });

  it.each([
    { sort: 'appl_id', field: 'appl_id', isStrict: true },
    { sort: 'award_amount', field: 'award_amount', isStrict: false },
    { sort: 'project_start', field: 'project_start_date', isStrict: false },
    { sort: 'award_notice', field: 'award_notice_date', isStrict: false },
    { sort: 'fiscal_year', field: 'fiscal_year', isStrict: false },
  ] as const)('by $sort sends $field, even with text', async ({ field, isStrict, sort }) => {
    nih.projects(projectRows(2));
    const answer = await search({ text: 'rows', sort, sort_order: 'asc' });
    expect(lastBody()).toMatchObject({ sort_field: field, sort_order: 'asc' });
    expect(lastBody()?.criteria).not.toHaveProperty('use_relevance');
    expect(answer).toMatchObject({ sort, sort_order: 'asc', strict_order: isStrict });
  });

  it('by relevance puts the best match first, whatever direction is asked for', async () => {
    nih.projects(projectRows(2));
    const answer = await search({ text: 'rows', sort: 'relevance', sort_order: 'asc' });
    expect(answer).toMatchObject({ sort: 'relevance', sort_order: 'desc' });
    expect(lastBody()).not.toHaveProperty('sort_order');
  });

  it('by relevance needs text', async () => {
    const { data, message } = await failureOf(TOOLS.search, {
      fiscal_years: [2024],
      sort: 'relevance',
    });
    expect(data.reason).toBe('conflicting_filters');
    expect(message).toMatch(/relevance.*text/);
    expect(nih.requests).toHaveLength(0);
  });
});

describe('the fields of a row', () => {
  it('shows dates and the recorded multi-year flag alongside the filters', async () => {
    nih.projects([projectRow({ multiyear_award_flag: 'Y' })]);
    const answer = await search({
      multiyear_only: true,
      date_filters: [{ field: 'date_added', to: '2024-02-17' }],
    });
    expect(lastBody()?.criteria).toEqual({
      multi_year_award_flag: true,
      exclude_subprojects: true,
      date_added: { from_date: '', to_date: '2024-02-17T23:59:59.999' },
    });
    expect(applied(answer)).toMatchObject({
      multiyear_only: ['true'],
      date_filters: ['date_added to 2024-02-17'],
    });
    expect(answer.projects[0]).toMatchObject({
      is_multiyear: true,
      award_notice_date: '2024-02-14',
      date_added: '2024-02-17',
    });
    expect(answer.text).toContain('multiyear_only: true');
    expect(answer.text).toContain('date_added to 2024-02-17');
    expect(answer.text).not.toContain('T23:59');
  });

  it('are asked for by name, without the narrative or the thirty kilobytes of terms', async () => {
    nih.projects([FULL_SOURCE_ROW]);
    const { projects } = await search({ text: 'tidal' });
    const fields = lastBody()?.include_fields ?? [];
    expect(fields).toEqual(expect.arrayContaining(['ApplId', 'FiscalYear', 'AgencyIcAdmin']));
    for (const heavy of ['Terms', 'AbstractText', 'ProgramOfficers', 'SpendingCategories']) {
      expect(fields).not.toContain(heavy);
    }
    const { abstract, program_officers, spending_categories, ...rest } = projects[0] ?? {};
    expect({ abstract, program_officers, spending_categories }).toEqual({
      abstract: null,
      program_officers: null,
      spending_categories: null,
    });
    for (const [name, value] of Object.entries(rest)) {
      expect([name, value]).toEqual([name, FULL_RECORD[name as keyof typeof FULL_RECORD]]);
    }
  });

  it.each([
    { part: 'abstract', fields: ['AbstractText'] },
    { part: 'spending_categories', fields: ['SpendingCategories', 'SpendingCategoriesDesc'] },
    { part: 'program_officers', fields: ['ProgramOfficers'] },
  ] as const)('gain $part when it is included', async ({ fields, part }) => {
    nih.projects([FULL_SOURCE_ROW]);
    const { projects } = await search({ text: 'tidal', include: [part] });
    expect(lastBody()?.include_fields).toEqual(expect.arrayContaining([...fields]));
    expect(projects[0]?.[part]).toEqual(FULL_RECORD[part]);
    const others = (['abstract', 'spending_categories', 'program_officers'] as const).filter(
      (name) => name !== part,
    );
    expect(others.map((name) => projects[0]?.[name])).toEqual([null, null]);
  });

  it('are null where the source holds nothing', async () => {
    nih.projects(() => ({
      body: { meta: { total: 1 }, results: [{ appl_id: 10_000_009, fiscal_year: 1987 }] },
    }));
    const { projects, search_url, text } = await search({ fiscal_years: [1987] });
    const { appl_id, fiscal_year, ...rest } = projects[0] ?? {};
    expect({ appl_id, fiscal_year }).toEqual({ appl_id: 10_000_009, fiscal_year: 1987 });
    expect(new Set(Object.values(rest))).toEqual(new Set([null]));
    expect(search_url).toBeNull();
    expect(text).not.toMatch(/\bnull\b|undefined|\$0/);
  });
});

describe('codes', () => {
  it('that are in no table are checked first, one request each, then used and reported', async () => {
    nih.projects(projectRows(3));
    const answer = await search({ study_sections: ['imgn'], activity_codes: ['Z9Z', 'R01'] });
    expect(nih.requests.map(({ body }) => [body.criteria, body.limit])).toEqual([
      [{ activity_codes: ['Z9Z'] }, 1],
      [{ full_study_sections: [{ srg_code: 'IMGN' }] }, 1],
      [
        {
          activity_codes: ['Z9Z', 'R01'],
          exclude_subprojects: true,
          full_study_sections: [{ srg_code: 'IMGN' }],
        },
        10,
      ],
    ]);
    expect(answer.code_resolution).toEqual(
      expect.arrayContaining([
        {
          input: 'activity_codes',
          value: 'Z9Z',
          sent_as: 'Z9Z',
          status: 'unlisted_confirmed',
          note: null,
        },
        {
          input: 'study_sections',
          value: 'imgn',
          sent_as: 'IMGN',
          status: 'unlisted_confirmed',
          note: null,
        },
      ]),
    );
    expect(answer.code_resolution).toHaveLength(2);
  });

  it('with no award in any year stop the search, and similar ones are offered', async () => {
    nih.projects([]);
    const { data, message, text } = await failureOf(TOOLS.search, { agencies: ['NCI', 'NCX'] });
    expect(data.reason).toBe('unknown_code');
    expect(message).toContain('NCX');
    const [{ suggestions }] = data.rejected as [{ suggestions: { code: string; name: string }[] }];
    expect(suggestions).toHaveLength(5);
    for (const { code, name } of suggestions) {
      expect(code).toMatch(/^NC/);
      expect(text).toContain(`${code} (${name})`);
    }
    expect(nih.requests.map(({ body }) => body.criteria)).toEqual([{ agencies: ['NCX'] }]);
  });

  it('are reported when they are only rewritten', async () => {
    nih.projects([projectRow()]);
    const answer = await search({ agencies: ['CA'], project_nums: ['5R01CA900001-03'] });
    expect(
      answer.code_resolution.map(({ input, sent_as, status, value }) => [
        input,
        value,
        sent_as,
        status,
      ]),
    ).toEqual([
      ['agencies', 'CA', 'NCI', 'normalized'],
      ['project_nums', '5R01CA900001-03', 'R01CA900001', 'normalized'],
    ]);
    expect(applied(answer)).toMatchObject({ agencies: ['NCI'], project_nums: ['R01CA900001'] });
    expect(nih.requests).toHaveLength(1);
  });
});

describe('grant numbers as papers write them', () => {
  const FILLED =
    'The serial number 90002 was filled to six digits, as 090002. If it had lost a digit, the grant meant is another one.';

  beforeEach(() => {
    serve(nih, {
      projects: [
        grantYear(10_000_061, 'R01CA900001', 2024),
        grantYear(10_000_062, 'P30CA090002', 2024),
        grantYear(10_000_063, 'K99HL900003', 2022),
        grantYear(10_000_064, 'R00HL900003', 2024),
      ],
    });
  });

  it('without an activity code are looked up together and sent as the grants found', async () => {
    const answer = await search({
      project_nums: ['CA-900001', 'NIH RO1 CA-900001-05A1', 'CA90002'],
    });
    expect(nih.requests.map(({ body }) => body.criteria.project_nums)).toEqual([
      ['CA900001', 'CA090002'],
      ['R01CA900001', 'P30CA090002'],
    ]);
    expect(answer.projects.map(({ core_project_num }) => core_project_num)).toEqual([
      'P30CA090002',
      'R01CA900001',
    ]);
    expect(answer.unmatched_values).toEqual([]);
    expect(applied(answer).project_nums).toEqual(['R01CA900001', 'P30CA090002']);
    expect(answer.code_resolution).toEqual([
      {
        input: 'project_nums',
        value: 'CA-900001',
        sent_as: 'R01CA900001',
        status: 'unlisted_confirmed',
        note: 'RePORTER holds one grant under CA900001.',
      },
      {
        input: 'project_nums',
        value: 'NIH RO1 CA-900001-05A1',
        sent_as: 'R01CA900001',
        status: 'normalized',
        note: 'The activity code RO1 was read as R01. Covers every year of the grant.',
      },
      {
        input: 'project_nums',
        value: 'CA90002',
        sent_as: 'P30CA090002',
        status: 'unlisted_confirmed',
        note: `RePORTER holds one grant under CA090002. ${FILLED}`,
      },
    ]);
    expect(answer.text).toContain(FILLED);
  });

  it('that several grants share stop the search, and every one of them is named', async () => {
    const { data, message, text } = await failureOf(TOOLS.search, {
      project_nums: ['R01CA900001', 'HL900003'],
    });
    const says = 'project_nums "HL900003" could be any of 2 grants: K99HL900003 or R00HL900003.';
    expect(message).toBe(says);
    expect(text).toContain(says);
    expect(data).toMatchObject({
      reason: 'ambiguous_identifier',
      ambiguous: [
        { input: 'project_nums', value: 'HL900003', grants: ['K99HL900003', 'R00HL900003'] },
      ],
    });
    // The lookup was sent, and the search was not.
    expect(nih.requests).toHaveLength(1);
  });

  it('that no grant has find nothing, and never every award', async () => {
    const answer = await search({ project_nums: ['CA900008', 'CA90009'] });
    expect(nih.requests.at(-1)?.body.criteria.project_nums).toEqual(['CA900008', 'CA090009']);
    expect(answer).toMatchObject({ projects: [], total: 0 });
    expect(answer.unmatched_values).toEqual([
      { filter: 'project_nums', value: 'CA900008' },
      { filter: 'project_nums', value: 'CA090009' },
    ]);
    expect(answer.notice).toContain('Nothing in this set matches "CA900008", "CA090009".');
  });
});

describe('base contract numbers in project_nums', () => {
  it('normalizes HHSN, expands 5-digit N bases, and keeps off-family substring hits with a notice', async () => {
    serve(nih, {
      projects: [
        contractYear(10_000_071, 'HHSN263201200031I-01', 2013),
        contractYear(10_000_072, '263201200031I-0-27100001-1', 2017),
        contractYear(10_000_073, 'N01HC95160-16-0-0', 2007, { core_project_num: 'N01HC95160-' }),
        contractYear(10_000_074, 'GS-10F-0050L/HHSP233201500115G', 2018),
      ],
    });

    const contractSearch = await search({
      project_nums: ['HHSN263201200031I', 'N01HC95160'],
    });
    expect(lastBody()?.criteria.project_nums).toEqual([
      '263201200031I',
      'N01HC95160',
      'N01HC095160',
    ]);
    expect(contractSearch.projects).toHaveLength(3);
    expect(contractSearch.unmatched_values).toEqual([]);
    expect(contractSearch.notice).toBeUndefined();
    expect(contractSearch.code_resolution).toEqual([
      {
        input: 'project_nums',
        value: 'HHSN263201200031I',
        sent_as: '263201200031I',
        status: 'normalized',
        note: 'The HHSN prefix was dropped so 263201200031I matches both prefixed and unprefixed RePORTER rows.',
      },
      {
        input: 'project_nums',
        value: 'N01HC95160',
        sent_as: 'N01HC095160',
        status: 'normalized',
        note: 'Added alongside N01HC95160 because RePORTER filed pre-FY2007 award-years under N01HC095160.',
      },
    ]);

    const offFamily = await search({ project_nums: ['HHSP233201500115G'] });
    expect(offFamily.total).toBe(1);
    expect(offFamily.projects).toHaveLength(1);
    expect(offFamily.unmatched_values).toEqual([
      { filter: 'project_nums', value: 'HHSP233201500115G' },
    ]);
    expect(offFamily.notice).toContain('RePORTER matches project_nums as substrings');
    expect(offFamily.notice).toContain('"GS-10F-0050L/HHSP233201500115G"');
    expect(offFamily.text).toContain('GS-10F-0050L/HHSP233201500115G');
  });
});

describe('text with an apostrophe', () => {
  it('is sent in both spellings, shown as typed, and the plain name is offered', async () => {
    nih.projects([projectRow()]);
    const answer = await search({ text: 'Parkinson’s disease' });
    expect(lastBody()?.criteria.advanced_text_search).toEqual({
      operator: 'and',
      search_field: ALL_TEXT,
      search_text: '("Parkinson\'s" OR "Parkinson’s") AND disease',
    });
    expect(applied(answer)).toMatchObject({
      text: ["Parkinson's disease"],
      text_operator: ['and'],
    });
    const says =
      'RePORTER takes a word with \'s and the same word without it for two different ones, and text has only the first. To cover both forms, write (Parkinson\'s OR Parkinson) in text, with text_operator "advanced".';
    expect(answer.notice).toBe(says);
    expect(answer.text).toContain(says);
  });

  it.each([
    { text: "O'Brien", text_operator: 'and' },
    { text: "Alzheimers' disease", text_operator: 'and' },
    { text: "(Parkinson's OR Parkinson) AND disease", text_operator: 'advanced' },
  ] as const)('has nothing to add to $text', async (input) => {
    nih.projects([projectRow()]);
    expect((await search(input)).notice).toBeUndefined();
  });
});

describe('text with exclusion signs or wildcards', () => {
  it.each<{ expectedSearchText: string; text: string; text_operator: 'advanced' | 'and' | 'or' }>([
    { text: 'cancer -breast', text_operator: 'and', expectedSearchText: 'cancer -breast' },
    { text: 'cancer -breast', text_operator: 'or', expectedSearchText: 'cancer -breast' },
    { text: 'cancer -breast', text_operator: 'advanced', expectedSearchText: 'cancer AND -breast' },
    { text: 'cancer !breast', text_operator: 'and', expectedSearchText: 'cancer !breast' },
    { text: '-breast cancer', text_operator: 'and', expectedSearchText: '-breast cancer' },
    { text: '(-breast)', text_operator: 'and', expectedSearchText: '-breast' },
    {
      text: 'cancer -"breast cancer"',
      text_operator: 'and',
      expectedSearchText: 'cancer AND "breast cancer"',
    },
  ])(
    'emits an exclusion notice for $text ($text_operator) without changing the query',
    async ({ expectedSearchText, text, text_operator }) => {
      nih.projects([projectRow()]);
      const answer = await search({ text, text_operator });
      expect(lastBody()?.criteria.advanced_text_search).toMatchObject({
        operator: text_operator,
        search_text: expectedSearchText,
      });
      expect(answer.notice).toContain('NOT');
      expect(answer.notice).toContain('text_operator "advanced"');
      expect(answer.text).toContain('text_operator "advanced"');
    },
  );

  it.each([
    'immunotherap*',
    'neuro*',
    '*kinase',
    'gene*',
    'tum?r',
    '(neuro*)',
    '"immunotherap* trial"',
  ])('emits a wildcard notice for %j without refusing', async (text) => {
    nih.projects([projectRow()]);
    const answer = await search({ text });
    expect(answer.notice).toMatch(/wildcard/i);
    expect(answer.notice).toContain('OR');
    expect(answer.text).toContain('OR');
  });

  it('combines both notices when exclusion sign and wildcard appear together', async () => {
    nih.projects([projectRow()]);
    const answer = await search({ text: 'immunotherap* -breast' });
    expect(answer.notice).toContain('NOT');
    expect(answer.notice).toMatch(/wildcard/i);
    expect(answer.text).toContain('NOT');
    expect(answer.text).toMatch(/wildcard/i);
  });

  it.each([
    'What drives metastasis?',
    'p53?',
    'HLA-A*02:01',
    'CYP2D6*4',
    '(-)-epigallocatechin',
    'cancer - breast',
    '"cancer -breast"',
    'cancer * breast',
    'CD4+',
    'Ca2+',
    'COVID-19',
    'beta-1',
    'alpha-1',
    'T-cell',
    '(1-4)',
    "3'-UTR",
  ])('emits no syntax notice for %j', async (text) => {
    nih.projects([projectRow()]);
    expect((await search({ text })).notice).toBeUndefined();
  });
});

describe('opportunity_numbers normalization and refusal', () => {
  it('normalizes spaces and reports them in code_resolution and applied_filters', async () => {
    nih.projects([projectRow({ opportunity_number: 'PAR-21-035' })]);
    const answer = await search({ opportunity_numbers: ['PAR 21-035'] });
    expect(lastBody()?.criteria.opportunity_numbers).toEqual(['PAR-21-035']);
    expect(applied(answer).opportunity_numbers).toEqual(['PAR-21-035']);
    expect(answer.code_resolution).toMatchObject([
      {
        input: 'opportunity_numbers',
        value: 'PAR 21-035',
        sent_as: 'PAR-21-035',
        status: 'normalized',
      },
    ]);
    expect(answer.unmatched_values).toEqual([]);
    expect(answer.notice).toBeUndefined();
  });

  it('refuses punctuation-only opportunity_numbers and org_names with invalid_filter', async () => {
    for (const input of [
      { opportunity_numbers: ['***'] },
      { opportunity_numbers: ['-'] },
      { org_names: ['*'] },
      { org_names: ['-'], org_match: 'exact' as const },
    ]) {
      const { data, text } = await failureOf(TOOLS.search, input);
      expect(data.reason).toBe('invalid_filter');
      expect(data.recovery?.hint).toContain('nihreporter_search_projects');
      expect(text).toContain('nihreporter_search_projects');
    }
    expect(nih.requests).toHaveLength(0);
  });
});

describe('applied_filters', () => {
  it('list every filter as sent, with the defaults that shape it and what the tool adds itself', async () => {
    nih.projects([projectRow()]);
    const answer = await search({
      agencies: ['ca'],
      org_names: ['LAKEHOLLOW'],
      pi_name: ' Marrowby ',
      pi_profile_ids: [99_000_001],
      text: 'rows',
    });
    expect(applied(answer)).toEqual({
      text: ['rows'],
      text_operator: ['and'],
      text_fields: ['title', 'abstract', 'terms'],
      agencies: ['NCI'],
      agency_role: ['administering'],
      org_names: ['LAKEHOLLOW'],
      org_match: ['contains'],
      pi_name: ['Marrowby'],
      pi_profile_ids: ['99000001'],
      include_subprojects: ['false'],
    });
  });

  it('leave out every filter that was not given', async () => {
    nih.projects([projectRow()]);
    const answer = await search({ fiscal_years: [2024], include_subprojects: true });
    expect(applied(answer)).toEqual({ fiscal_years: ['2024'], include_subprojects: ['true'] });
  });
});
