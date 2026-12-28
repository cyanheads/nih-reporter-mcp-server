/**
 * @fileoverview What each filter sends to NIH and what the answer says was applied. The source ignores a
 * criterion it doesn't know and returns every award, so each request body is compared whole.
 * @module tests/mcp-server/tools/project-filters-criteria.test
 */

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  appliedFilters,
  NO_FILTERS,
  projectFilterShape,
  toCriteria,
  validateFilters,
} from '@/mcp-server/tools/project-filters.js';
import { projectRows } from '../../fixtures/source-rows.js';
import { settle, useFakeClock } from '../../helpers/fake-clock.js';
import { useFakeNih } from '../../helpers/fake-nih.js';
import { type FilterInput, filtersFrom, searchWith } from '../../helpers/filters.js';
import { serve } from '../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

interface Case {
  applied: Record<string, string[]>;
  criteria: Record<string, unknown>;
  input: FilterInput;
  name: string;
}

const cases: Case[] = [
  {
    name: 'text, with its defaults',
    input: { text: 'tidal "marsh birds"' },
    criteria: {
      advanced_text_search: {
        operator: 'and',
        search_field: 'projecttitle,abstracttext,terms',
        search_text: 'tidal AND "marsh birds"',
      },
    },
    applied: {
      text: ['tidal "marsh birds"'],
      text_operator: ['and'],
      text_fields: ['title', 'abstract', 'terms'],
    },
  },
  {
    name: 'text with an operator and fewer fields',
    input: { text: 'marsh AND NOT tidal', text_operator: 'advanced', text_fields: ['title'] },
    criteria: {
      advanced_text_search: {
        operator: 'advanced',
        search_field: 'projecttitle',
        search_text: 'marsh AND NOT tidal',
      },
    },
    applied: {
      text: ['marsh AND NOT tidal'],
      text_operator: ['advanced'],
      text_fields: ['title'],
    },
  },
  {
    name: 'fiscal_years',
    input: { fiscal_years: [1985, 2024] },
    criteria: { fiscal_years: [1985, 2024] },
    applied: { fiscal_years: ['1985', '2024'] },
  },
  {
    name: 'active_only',
    input: { active_only: true },
    criteria: { include_active_projects: true },
    applied: { active_only: ['true'] },
  },
  {
    name: 'multiyear_only',
    input: { multiyear_only: true },
    criteria: { multi_year_award_flag: true },
    applied: { multiyear_only: ['true'] },
  },
  {
    name: 'agencies, administering by default',
    input: { agencies: ['NCI', 'CDC'] },
    criteria: { agencies: ['NCI', 'ALLCDC'] },
    applied: { agencies: ['NCI', 'ALLCDC'], agency_role: ['administering'] },
  },
  {
    name: 'agencies as funders',
    input: { agencies: ['NCI'], agency_role: 'funding' },
    criteria: { agencies: ['NCI'], is_agency_admin: false, is_agency_funding: true },
    applied: { agencies: ['NCI'], agency_role: ['funding'] },
  },
  {
    name: 'activity_codes',
    input: { activity_codes: ['R01', 'k99'] },
    criteria: { activity_codes: ['R01', 'K99'] },
    applied: { activity_codes: ['R01', 'K99'] },
  },
  {
    name: 'award_types',
    input: { award_types: ['1', '4n'] },
    criteria: { award_types: ['1', '4N'] },
    applied: { award_types: ['1', '4N'] },
  },
  {
    name: 'funding_mechanisms, whose criterion is singular',
    input: { funding_mechanisms: ['Research Centers', 'SB'] },
    criteria: { funding_mechanism: ['RC', 'SB'] },
    applied: { funding_mechanisms: ['RC', 'SB'] },
  },
  {
    name: 'spending_categories, any of them',
    input: { spending_categories: ["Alzheimer's Disease", '55'] },
    criteria: { spending_categories: { match_all: false, values: [40, 55] } },
    applied: { spending_categories: ['40', '55'] },
  },
  {
    name: 'spending_categories, all of them',
    input: { spending_categories: ['40', '55'], match_all_categories: true },
    criteria: { spending_categories: { match_all: true, values: [40, 55] } },
    applied: { spending_categories: ['40', '55'], match_all_categories: ['true'] },
  },
  {
    name: 'study_sections',
    input: { study_sections: ['Imaginary Studies Study Section[IMGN]'] },
    criteria: { full_study_sections: [{ srg_code: 'IMGN' }] },
    applied: { study_sections: ['IMGN'] },
  },
  {
    name: 'project_nums, as core numbers',
    input: { project_nums: ['5R01CA900001-03S1', 'P30-CA-900010'] },
    criteria: { project_nums: ['R01CA900001', 'P30CA900010'] },
    applied: { project_nums: ['R01CA900001', 'P30CA900010'] },
  },
  {
    name: 'pi_profile_ids',
    input: { pi_profile_ids: [99_000_001, 99_000_002] },
    criteria: { pi_profile_ids: [99_000_001, 99_000_002] },
    applied: { pi_profile_ids: ['99000001', '99000002'] },
  },
  {
    name: 'org_names by words',
    input: { org_names: ['Lakehollow', 'WESTERMOOR'] },
    criteria: { org_names: ['Lakehollow', 'WESTERMOOR'] },
    applied: { org_names: ['Lakehollow', 'WESTERMOOR'], org_match: ['contains'] },
  },
  {
    name: 'org_names as whole names',
    input: { org_names: ['WESTERMOOR COLLEGE'], org_match: 'exact' },
    criteria: {
      org_names_exact_match: ['WESTERMOOR COLLEGE', 'WESTERMOOR  COLLEGE', 'WESTERMOOR COLLEGE '],
    },
    applied: { org_names: ['WESTERMOOR COLLEGE'], org_match: ['exact'] },
  },
  {
    name: 'org_states',
    input: { org_states: ['mn', 'New Mexico'] },
    criteria: { org_states: ['MN', 'NM'] },
    applied: { org_states: ['MN', 'NM'] },
  },
  {
    name: 'org_countries',
    input: { org_countries: ['CANADA', 'NEW ZEALAND'] },
    criteria: { org_countries: ['CANADA', 'NEW ZEALAND'] },
    applied: { org_countries: ['CANADA', 'NEW ZEALAND'] },
  },
  {
    name: 'organization_types, whose criterion is singular',
    input: { organization_types: ['10', 'Schools of Medicine'] },
    criteria: { organization_type: ['10', 'SCHOOLS OF MEDICINE'] },
    applied: { organization_types: ['10', 'SCHOOLS OF MEDICINE'] },
  },
  {
    name: 'departments',
    input: { departments: ['biochemistry'] },
    criteria: { dept_types: ['BIOCHEMISTRY'] },
    applied: { departments: ['BIOCHEMISTRY'] },
  },
  {
    name: 'opportunity_numbers',
    input: { opportunity_numbers: ['PAR-00-001'] },
    criteria: { opportunity_numbers: ['PAR-00-001'] },
    applied: { opportunity_numbers: ['PAR-00-001'] },
  },
  {
    name: 'award_amount_min alone, with both bounds',
    input: { award_amount_min: 250_000 },
    criteria: { award_amount_range: { min_amount: 250_000, max_amount: 2_147_483_647 } },
    applied: { award_amount_min: ['250000'] },
  },
  {
    name: 'award_amount_max alone, with both bounds',
    input: { award_amount_max: 250_000 },
    criteria: { award_amount_range: { min_amount: 0, max_amount: 250_000 } },
    applied: { award_amount_max: ['250000'] },
  },
  {
    name: 'an award amount of zero, which is a bound and not a blank',
    input: { award_amount_max: 0 },
    criteria: { award_amount_range: { min_amount: 0, max_amount: 0 } },
    applied: { award_amount_max: ['0'] },
  },
  {
    name: 'a minimum of zero, which leaves out awards without an amount',
    input: { award_amount_min: 0 },
    criteria: { award_amount_range: { min_amount: 0, max_amount: 2_147_483_647 } },
    applied: { award_amount_min: ['0'] },
  },
  {
    name: 'both award amounts',
    input: { award_amount_min: 1, award_amount_max: 2_147_483_647 },
    criteria: { award_amount_range: { min_amount: 1, max_amount: 2_147_483_647 } },
    applied: { award_amount_min: ['1'], award_amount_max: ['2147483647'] },
  },
  {
    name: 'a date range on project_start',
    input: { date_filters: [{ field: 'project_start', from: '2023-10-01', to: '2024-09-30' }] },
    criteria: {
      project_start_date: { from_date: '2023-10-01', to_date: '2024-09-30T23:59:59.999' },
    },
    applied: { date_filters: ['project_start from 2023-10-01 to 2024-09-30'] },
  },
  {
    name: 'an open end on project_end',
    input: { date_filters: [{ field: 'project_end', from: '2026-12-22' }] },
    criteria: { project_end_date: { from_date: '2026-12-22', to_date: '' } },
    applied: { date_filters: ['project_end from 2026-12-22'] },
  },
  {
    name: 'an open start on award_notice',
    input: { date_filters: [{ field: 'award_notice', to: '2024-02-29' }] },
    criteria: { award_notice_date: { from_date: '', to_date: '2024-02-29T23:59:59.999' } },
    applied: { date_filters: ['award_notice to 2024-02-29'] },
  },
  {
    name: 'one day on date_added',
    input: { date_filters: [{ field: 'date_added', from: '2024-02-17', to: '2024-02-17' }] },
    criteria: { date_added: { from_date: '2024-02-17', to_date: '2024-02-17T23:59:59.999' } },
    applied: { date_filters: ['date_added from 2024-02-17 to 2024-02-17'] },
  },
];

/** A search answered with one row, and what it sent and reported. */
async function run(input: FilterInput) {
  nih.projects(projectRows(1));
  const { applied } = await settle(searchWith(input));
  return {
    applied: Object.fromEntries(applied.map(({ filter, values }) => [filter, values])),
    criteria: nih.requests.at(-1)?.body.criteria,
  };
}

describe('one filter alone', () => {
  it.each(cases)('sends $name and reports it', async ({ applied, criteria, input }) => {
    expect(await run(input)).toEqual({ applied, criteria });
  });

  it('has a case for every input', () => {
    const inputs = new Set(cases.flatMap(({ input }) => Object.keys(input)));
    expect(Object.keys(projectFilterShape).filter((name) => !inputs.has(name))).toEqual([]);
  });

  it('resolves countries and preserves the typed value in code_resolution', async () => {
    nih.projects(projectRows(1));
    const { applied, codeResolution } = await settle(
      searchWith({ org_countries: ['New Zealand'] }),
    );
    expect(Object.fromEntries(applied.map(({ filter, values }) => [filter, values]))).toEqual({
      org_countries: ['NEW ZEALAND'],
    });
    expect(nih.requests.at(-1)?.body.criteria).toEqual({ org_countries: ['NEW ZEALAND'] });
    expect(codeResolution).toEqual([
      {
        input: 'org_countries',
        value: 'New Zealand',
        sent_as: 'NEW ZEALAND',
        status: 'normalized',
        note: null,
      },
    ]);
  });

  it('sends both typed and accent-stripped org_names while keeping typed values in applied_filters', async () => {
    expect(await run({ org_names: ['Université de Montréal'] })).toEqual({
      applied: { org_names: ['Université de Montréal'], org_match: ['contains'] },
      criteria: { org_names: ['Université de Montréal', 'Universite de Montreal'] },
    });
    const exact = await run({ org_names: ['Université de Montréal'], org_match: 'exact' });
    expect(exact.applied).toEqual({
      org_names: ['Université de Montréal'],
      org_match: ['exact'],
    });
    expect(exact.criteria?.org_names_exact_match).toEqual(
      expect.arrayContaining([
        'Université de Montréal',
        'Universite de Montreal',
        'Universite  de Montreal',
        'Universite de Montreal ',
      ]),
    );
  });

  it('normalizes spaces in opportunity_numbers, splits space-separated whole numbers, and leaves valid forms unchanged', async () => {
    nih.projects(projectRows(1));
    const joined = await settle(
      searchWith({ opportunity_numbers: ['PAR 21-035', 'PAR - 21 - 035', 'RFA CA 21 001'] }),
    );
    expect(nih.requests.at(-1)?.body.criteria).toEqual({
      opportunity_numbers: ['PAR-21-035', 'RFA-CA-21-001'],
    });
    expect(joined.applied).toEqual([
      { filter: 'opportunity_numbers', values: ['PAR-21-035', 'RFA-CA-21-001'] },
    ]);
    expect(joined.codeResolution).toMatchObject([
      {
        input: 'opportunity_numbers',
        value: 'PAR 21-035',
        sent_as: 'PAR-21-035',
        status: 'normalized',
      },
      {
        input: 'opportunity_numbers',
        value: 'PAR - 21 - 035',
        sent_as: 'PAR-21-035',
        status: 'normalized',
      },
      {
        input: 'opportunity_numbers',
        value: 'RFA CA 21 001',
        sent_as: 'RFA-CA-21-001',
        status: 'normalized',
      },
    ]);

    nih.projects(projectRows(1));
    const split = await settle(searchWith({ opportunity_numbers: ['PAR-21-035 RFA-CA-21-001'] }));
    expect(nih.requests.at(-1)?.body.criteria).toEqual({
      opportunity_numbers: ['PAR-21-035', 'RFA-CA-21-001'],
    });
    expect(split.applied).toEqual([
      { filter: 'opportunity_numbers', values: ['PAR-21-035', 'RFA-CA-21-001'] },
    ]);
    expect(split.codeResolution).toMatchObject([
      {
        input: 'opportunity_numbers',
        value: 'PAR-21-035 RFA-CA-21-001',
        sent_as: 'PAR-21-035',
        status: 'normalized',
      },
      {
        input: 'opportunity_numbers',
        value: 'PAR-21-035 RFA-CA-21-001',
        sent_as: 'RFA-CA-21-001',
        status: 'normalized',
      },
    ]);

    nih.projects(projectRows(1));
    const unchanged = [
      'par-21-035',
      'CA98-013',
      'PA-20-18',
      'RFA-CA-21',
      'PAR-21-*',
      'RFA-*-21-001',
    ];
    const kept = await settle(searchWith({ opportunity_numbers: unchanged }));
    expect(nih.requests.at(-1)?.body.criteria).toEqual({ opportunity_numbers: unchanged });
    expect(kept.applied).toEqual([{ filter: 'opportunity_numbers', values: unchanged }]);
    expect(kept.codeResolution).toEqual([]);
  });
});

describe('grant numbers without their activity code', () => {
  /** What the search itself sent and reported, after the lookup. */
  const searchFor = async (project_nums: string[]) => {
    serve(nih, { projects: projectRows(3) });
    const { applied } = await settle(searchWith({ project_nums }));
    return { applied, sent: nih.requests.map(({ body }) => body.criteria.project_nums) };
  };

  it('are sent as the grants they belong to', async () => {
    expect(await searchFor(['CA900001'])).toEqual({
      applied: [{ filter: 'project_nums', values: ['R01CA900001'] }],
      sent: [['CA900001'], ['R01CA900001']],
    });
  });

  // Left out, they would leave no criterion, and the source answers that with every award it has.
  it('stay in the request when none of them is on record', async () => {
    expect(await searchFor(['CA900008', 'CA90009'])).toEqual({
      applied: [{ filter: 'project_nums', values: ['CA900008', 'CA090009'] }],
      sent: [
        ['CA900008', 'CA090009'],
        ['CA900008', 'CA090009'],
      ],
    });
  });
});

describe('several filters together', () => {
  it('sends every one of them in one request', async () => {
    const { applied, criteria } = await run({
      text: 'marsh',
      text_operator: 'or',
      text_fields: ['terms', 'abstract'],
      fiscal_years: [2023, 2024],
      agencies: ['CA'],
      agency_role: 'funding',
      activity_codes: ['r01'],
      spending_categories: ['40'],
      project_nums: ['R01CA900001'],
      org_names: ['LAKEHOLLOW'],
      org_states: ['Minnesota'],
      award_amount_min: 5,
      award_amount_max: 5,
      date_filters: [
        { field: 'project_start', from: '2020-01-01' },
        { field: 'project_end', to: '2030-01-01' },
        { field: 'award_notice', from: '2023-01-01', to: '2023-12-31' },
        { field: 'date_added', from: '2023-01-01' },
      ],
    });
    expect(nih.requests).toHaveLength(1);
    expect(criteria).toEqual({
      advanced_text_search: {
        operator: 'or',
        search_field: 'terms,abstracttext',
        search_text: 'marsh',
      },
      fiscal_years: [2023, 2024],
      agencies: ['NCI'],
      is_agency_admin: false,
      is_agency_funding: true,
      activity_codes: ['R01'],
      spending_categories: { match_all: false, values: [40] },
      project_nums: ['R01CA900001'],
      org_names: ['LAKEHOLLOW'],
      org_states: ['MN'],
      award_amount_range: { min_amount: 5, max_amount: 5 },
      project_start_date: { from_date: '2020-01-01', to_date: '' },
      project_end_date: { from_date: '', to_date: '2030-01-01T23:59:59.999' },
      award_notice_date: { from_date: '2023-01-01', to_date: '2023-12-31T23:59:59.999' },
      date_added: { from_date: '2023-01-01', to_date: '' },
    });
    expect(applied).toEqual({
      text: ['marsh'],
      text_operator: ['or'],
      text_fields: ['terms', 'abstract'],
      fiscal_years: ['2023', '2024'],
      agencies: ['NCI'],
      agency_role: ['funding'],
      activity_codes: ['R01'],
      spending_categories: ['40'],
      project_nums: ['R01CA900001'],
      org_names: ['LAKEHOLLOW'],
      org_match: ['contains'],
      org_states: ['MN'],
      award_amount_min: ['5'],
      award_amount_max: ['5'],
      date_filters: [
        'project_start from 2020-01-01',
        'project_end to 2030-01-01',
        'award_notice from 2023-01-01 to 2023-12-31',
        'date_added from 2023-01-01',
      ],
    });
  });

  it('never asks for active awards and fiscal years at once', async () => {
    const input = fc.record(
      {
        active_only: fc.boolean(),
        agencies: fc.constantFrom([], ['NCI']),
        fiscal_years: fc.array(fc.integer({ min: 1985, max: 2030 }), { maxLength: 3 }),
        text: fc.constantFrom('', 'marsh'),
      },
      { requiredKeys: [] },
    );
    let sent = 0;
    await fc.assert(
      fc.property(input, (given) => {
        const filters = filtersFrom(given);
        try {
          validateFilters(filters);
        } catch {
          return;
        }
        sent += 1;
        const criteria = toCriteria(filters);
        expect('include_active_projects' in criteria && 'fiscal_years' in criteria).toBe(false);
      }),
    );
    expect(sent).toBeGreaterThan(0);
  });
});

describe('filters that are not in effect', () => {
  it('sends and reports nothing for no input', () => {
    expect(toCriteria(NO_FILTERS)).toEqual({});
    expect(appliedFilters(NO_FILTERS)).toEqual([]);
  });

  it.each<{ input: FilterInput; name: string }>([
    { name: 'booleans that are false', input: { active_only: false, match_all_categories: false } },
    { name: 'no multi-year restriction', input: { multiyear_only: false } },
    {
      name: 'an input that only qualifies one that is missing',
      input: { text_operator: 'or', text_fields: ['title'], org_match: 'exact' },
    },
    { name: 'a role that is the default', input: { agency_role: 'administering' } },
    { name: 'empty lists', input: { agencies: [], fiscal_years: [], date_filters: [] } },
  ])('leaves out $name', async ({ input }) => {
    const { applied, criteria } = await run({ ...input, org_states: ['MN'] });
    expect(criteria).toEqual({ org_states: ['MN'] });
    expect(applied).toEqual({ org_states: ['MN'] });
  });

  it('reads a form with every field left blank as one with no filter', () => {
    const blankForm = Object.fromEntries(
      Object.keys(projectFilterShape).map((name) => [name, '']),
    ) as FilterInput;
    // A form sends its switches as booleans, and leaves a number it doesn't have out.
    const { award_amount_max: _max, award_amount_min: _min, ...texts } = blankForm;
    const filters = filtersFrom({
      ...texts,
      active_only: false,
      match_all_categories: false,
      multiyear_only: false,
    });
    expect(toCriteria(filters)).toEqual({});
    expect(appliedFilters(filters)).toEqual([]);
  });
});
