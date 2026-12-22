/**
 * @fileoverview What a search sends to NIH: each filter as the criterion it stands for, the sort, the fields,
 * and the code checks that come first, with every filter in effect reported back.
 * @module tests/mcp-server/tools/definitions/search-projects-request.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { FULL_RECORD, FULL_SOURCE_ROW } from '../../../fixtures/full-project.js';
import { projectRow, projectRows } from '../../../fixtures/source-rows.js';
import { settle, useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import { failureOf, type SearchAnswer, search, TOOLS } from '../../../helpers/lookup-tools.js';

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
      criteria: { org_names_exact_match: ['NORTH LAKEHOLLOW STATE UNIVERSITY'] },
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
        award_notice_date: { from_date: '', to_date: '2024-09-30' },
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
