/**
 * @fileoverview Filters refused before NIH is asked anything: by the rules between them, and by the schema.
 * @module tests/mcp-server/tools/project-filters-validation.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, describe, expect, it } from 'vitest';
import {
  projectFilterShape,
  readGrantNumbers,
  validateFilters,
} from '@/mcp-server/tools/project-filters.js';
import { rejectionOf, settle, useFakeClock } from '../../helpers/fake-clock.js';
import { useFakeNih } from '../../helpers/fake-nih.js';
import { type FilterInput, filtersFrom, refusedPaths, searchWith } from '../../helpers/filters.js';

useFakeClock();
const nih = useFakeNih();

/** The error a search with these filters ends in. */
const refusal = (input: FilterInput) => settle(rejectionOf(searchWith(input)));

describe('refusals', () => {
  afterEach(() => {
    expect(nih.requests).toEqual([]);
  });

  describe('no_filters', () => {
    it.each<{ input: FilterInput; name: string }>([
      { name: 'nothing', input: {} },
      { name: 'multiyear_only off', input: { multiyear_only: false } },
      { name: 'blanks only', input: { text: '  ', agencies: ['', ' '], org_names: '' } },
      { name: 'switches that are off', input: { active_only: false, match_all_categories: false } },
      {
        name: 'inputs that only qualify others',
        input: { text_operator: 'or', text_fields: ['terms'], org_match: 'exact' },
      },
      { name: 'a role without agencies', input: { agency_role: 'funding' } },
    ])('is the answer to $name', async ({ input }) => {
      expect(await refusal(input)).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'no_filters' },
      });
    });

    it('is not raised when the tool narrows the search by an input of its own', () => {
      expect(() => validateFilters(filtersFrom(), true)).not.toThrow();
    });
  });

  describe('conflicting_filters', () => {
    it.each<{ input: FilterInput; name: string; names: string[] }>([
      {
        name: 'active_only with fiscal_years',
        input: { active_only: true, fiscal_years: [2024] },
        names: ['active_only', 'fiscal_years'],
      },
      {
        name: 'match_all_categories without categories',
        input: { text: 'marsh', match_all_categories: true },
        names: ['match_all_categories', 'spending_categories'],
      },
      {
        name: 'match_all_categories with blank categories',
        input: { text: 'marsh', match_all_categories: true, spending_categories: [''] },
        names: ['match_all_categories', 'spending_categories'],
      },
      {
        name: 'the funding role without agencies',
        input: { text: 'marsh', agency_role: 'funding' },
        names: ['agency_role', 'agencies'],
      },
    ])('is raised for $name, naming both', async ({ input, names }) => {
      const error = await refusal(input);
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'conflicting_filters' },
      });
      for (const name of names) expect(error.message).toContain(name);
    });

    it('is raised even when the tool has a filter of its own', () => {
      const filters = filtersFrom({ agency_role: 'funding' });
      expect(() => validateFilters(filters, true)).toThrow(/agency_role/);
    });

    it('leaves each of the inputs alone when it stands without the other', () => {
      expect(() => validateFilters(filtersFrom({ active_only: true }))).not.toThrow();
      expect(() => validateFilters(filtersFrom({ fiscal_years: [2024] }))).not.toThrow();
    });
  });

  describe('invalid_range', () => {
    it.each<{ input: FilterInput; name: string; says: string[] }>([
      {
        name: 'a minimum amount above the maximum',
        input: { award_amount_min: 500, award_amount_max: 499 },
        says: ['award_amount_min', '500', 'award_amount_max', '499'],
      },
      {
        name: 'a from after its to',
        input: { date_filters: [{ field: 'project_end', from: '2024-03-01', to: '2024-02-29' }] },
        says: ['project_end', '2024-03-01', '2024-02-29'],
      },
      {
        name: 'a date filter with neither end',
        input: { date_filters: [{ field: 'award_notice' }] },
        says: ['award_notice'],
      },
      {
        name: 'a date filter with both ends blank',
        input: { date_filters: [{ field: 'award_notice', from: '', to: ' ' }] },
        says: ['award_notice'],
      },
      {
        name: 'a date field given twice',
        input: {
          date_filters: [
            { field: 'date_added', from: '2024-01-01' },
            { field: 'date_added', to: '2024-12-31' },
          ],
        },
        says: ['date_added'],
      },
      {
        name: 'a bad range behind a good one',
        input: {
          date_filters: [
            { field: 'project_start', from: '2020-01-01' },
            { field: 'project_end', from: '2025-01-02', to: '2025-01-01' },
          ],
        },
        says: ['project_end'],
      },
    ])('is raised for $name', async ({ input, says }) => {
      const error = await refusal(input);
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'invalid_range' },
      });
      for (const part of says) expect(error.message).toContain(part);
    });

    it('is not raised for a range of one value', () => {
      const filters = filtersFrom({
        award_amount_min: 500,
        award_amount_max: 500,
        date_filters: [{ field: 'project_end', from: '2024-02-29', to: '2024-02-29' }],
      });
      expect(() => validateFilters(filters)).not.toThrow();
    });
  });

  describe('invalid_identifier', () => {
    it('lists every value that is not a grant or base contract number, as it was given', async () => {
      const error = await refusal({
        project_nums: [
          'R01CA900001',
          'r01ca900',
          '10000001',
          'HHSP233209900059I',
          '233-03-0034-10',
          '5P30CA900010-10',
          'N01HC95160-27-0-1',
          'CA900011, CA900012',
          'CA900013',
        ],
      });
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'invalid_identifier',
          rejected: [
            'r01ca900',
            '10000001',
            '233-03-0034-10',
            'N01HC95160-27-0-1',
            'CA900011, CA900012',
          ],
        },
      });
      expect(error.message).toBe(
        'Each entry of project_nums has to be one grant or base contract number, and these are not: "r01ca900", "10000001", "233-03-0034-10", "N01HC95160-27-0-1", "CA900011, CA900012".',
      );
    });
  });

  describe('invalid_filter', () => {
    it.each<{ input: FilterInput; name: string; rejected: string[] }>([
      {
        name: 'opportunity_numbers "***"',
        input: { opportunity_numbers: ['***'] },
        rejected: ['***'],
      },
      { name: 'opportunity_numbers "*"', input: { opportunity_numbers: ['*'] }, rejected: ['*'] },
      { name: 'opportunity_numbers "-"', input: { opportunity_numbers: ['-'] }, rejected: ['-'] },
      {
        name: 'opportunity_numbers "---"',
        input: { opportunity_numbers: ['---'] },
        rejected: ['---'],
      },
      { name: 'opportunity_numbers "."', input: { opportunity_numbers: ['.'] }, rejected: ['.'] },
      {
        name: 'mixed valid and punctuation-only opportunity_numbers',
        input: { opportunity_numbers: ['PAR-21-035', '***', '-'] },
        rejected: ['***', '-'],
      },
      { name: 'org_names "*" in contains mode', input: { org_names: ['*'] }, rejected: ['*'] },
      {
        name: 'org_names "*" in exact mode',
        input: { org_names: ['*'], org_match: 'exact' },
        rejected: ['*'],
      },
      { name: 'org_names "-" in contains mode', input: { org_names: ['-'] }, rejected: ['-'] },
      {
        name: 'org_names "." in exact mode',
        input: { org_names: ['.'], org_match: 'exact' },
        rejected: ['.'],
      },
      { name: 'org_names "---"', input: { org_names: ['---'] }, rejected: ['---'] },
    ])('refuses $name before calling NIH', async ({ input, rejected }) => {
      const error = await refusal(input);
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'invalid_filter', rejected },
      });
      for (const value of rejected) expect(error.message).toContain(`"${value}"`);
    });

    it('accepts valid opportunity numbers, prefixes, wildcards, and org names with letters or digits', () => {
      expect(() =>
        validateFilters(
          filtersFrom({
            opportunity_numbers: [
              'PAR-21-035',
              'par-21-035',
              'CA98-013',
              'PA-20-18',
              'RFA-CA-21',
              'PAR-21-*',
              'RFA-*-21-001',
            ],
            org_names: ['3M', 'A&M', 'LAKEHOLLOW'],
          }),
        ),
      ).not.toThrow();
    });
  });
});

describe('readGrantNumbers', () => {
  it('pairs each value with what it is read as and keeps the order', () => {
    expect(
      readGrantNumbers([
        '5R01CA900001-03',
        'ca900011',
        'p30 ca900010',
        'HHSN272201400008C',
        '75N93019C00051',
        'N01HC95160',
      ]),
    ).toMatchObject([
      { grant: { kind: 'grant', core: 'R01CA900001' }, value: '5R01CA900001-03' },
      { grant: { kind: 'short', number: 'CA900011' }, value: 'ca900011' },
      { grant: { kind: 'grant', core: 'P30CA900010' }, value: 'p30 ca900010' },
      { grant: { kind: 'contract', base: '272201400008C' }, value: 'HHSN272201400008C' },
      { grant: { kind: 'contract', base: '75N93019C00051' }, value: '75N93019C00051' },
      {
        grant: { kind: 'contract', base: 'N01HC95160', zeroFilledCore: 'N01HC095160' },
        value: 'N01HC95160',
      },
    ]);
    expect(readGrantNumbers([])).toEqual([]);
  });
});

describe('the schema', () => {
  it.each<{ input: unknown; name: string; path: string }>([
    { name: 'a fiscal year of 1984', input: { fiscal_years: [1984] }, path: 'fiscal_years.0' },
    { name: 'half a year', input: { fiscal_years: [2023, 2024.5] }, path: 'fiscal_years.1' },
    {
      name: 'a year that is not a number',
      input: { fiscal_years: ['FY24'] },
      path: 'fiscal_years.0',
    },
    {
      name: 'February 30',
      input: { date_filters: [{ field: 'project_end', from: '2024-02-30' }] },
      path: 'date_filters.0.from',
    },
    {
      name: 'February 29 outside a leap year',
      input: { date_filters: [{ field: 'project_end', to: '2023-02-29' }] },
      path: 'date_filters.0.to',
    },
    {
      name: 'a date with a time',
      input: { date_filters: [{ field: 'project_end', to: '2024-02-01T00:00:00' }] },
      path: 'date_filters.0.to',
    },
    {
      name: 'a date in another layout',
      input: { date_filters: [{ field: 'project_end', to: '02/01/2024' }] },
      path: 'date_filters.0.to',
    },
    {
      name: 'an unknown date field',
      input: { date_filters: [{ field: 'budget_end', to: '2024-02-01' }] },
      path: 'date_filters.0.field',
    },
    {
      name: 'a misspelled end of a date range',
      input: { date_filters: [{ field: 'project_end', until: '2024-02-01' }] },
      path: 'date_filters.0',
    },
    { name: 'an unknown operator', input: { text_operator: 'near' }, path: 'text_operator' },
    { name: 'an unknown text field', input: { text_fields: ['authors'] }, path: 'text_fields.0' },
    { name: 'an unknown role', input: { agency_role: 'both' }, path: 'agency_role' },
    { name: 'an unknown match', input: { org_match: 'fuzzy' }, path: 'org_match' },
    { name: 'a profile id of zero', input: { pi_profile_ids: [0] }, path: 'pi_profile_ids.0' },
    {
      name: 'a profile id past what the source reads',
      input: { pi_profile_ids: [7, 2_147_483_648] },
      path: 'pi_profile_ids.1',
    },
    {
      name: 'a name for a profile id',
      input: { pi_profile_ids: ['Marrowby'] },
      path: 'pi_profile_ids.0',
    },
    { name: 'a negative amount', input: { award_amount_min: -1 }, path: 'award_amount_min' },
    { name: 'cents', input: { award_amount_max: 10.5 }, path: 'award_amount_max' },
    {
      name: 'an amount past what the source reads',
      input: { award_amount_max: 2_147_483_648 },
      path: 'award_amount_max',
    },
  ])('refuses $name', ({ input, path }) => {
    expect(refusedPaths(input)).toEqual([path]);
  });

  it.each([
    ['fiscal_years', 50, (index: number) => 1985 + index],
    ['agencies', 25, (index: number) => `A${index}`],
    ['activity_codes', 25, (index: number) => `R${index}`],
    ['award_types', 12, (index: number) => `T${index}`],
    ['funding_mechanisms', 12, (index: number) => `M${index}`],
    ['spending_categories', 25, (index: number) => `${index + 1}`],
    ['study_sections', 5, (index: number) => `S${index}`],
    ['project_nums', 50, (index: number) => `R01CA9000${index + 10}`],
    ['pi_profile_ids', 50, (index: number) => index + 1],
    ['org_names', 25, (index: number) => `ORG ${index}`],
    ['org_states', 60, (index: number) => `S${index}`],
    ['org_countries', 25, (index: number) => `COUNTRY ${index}`],
    ['organization_types', 25, (index: number) => `T${index}`],
    ['departments', 25, (index: number) => `D${index}`],
    ['opportunity_numbers', 25, (index: number) => `PA-${index}`],
  ] as const)('takes %s up to %i values and no more', (name, most, valueAt) => {
    const values = (count: number) => Array.from({ length: count }, (_, index) => valueAt(index));
    expect(refusedPaths({ [name]: values(most) })).toEqual([]);
    expect(refusedPaths({ [name]: values(most + 1) })).toEqual([name]);
  });

  it('takes four date ranges and no more', () => {
    const range = { field: 'project_end', to: '2024-02-01' };
    expect(refusedPaths({ date_filters: [range, range, range, range] })).toEqual([]);
    expect(refusedPaths({ date_filters: [range, range, range, range, range] })).toEqual([
      'date_filters',
    ]);
  });

  it('takes the first year RePORTER holds and a leap day', () => {
    const filters = filtersFrom({
      fiscal_years: [1985],
      date_filters: [{ field: 'project_end', from: '2024-02-29' }],
    });
    expect(filters.fiscal_years).toEqual([1985]);
    expect(filters.date_filters).toEqual([{ field: 'project_end', from: '2024-02-29' }]);
  });

  it('has these inputs and no others', () => {
    expect(Object.keys(projectFilterShape).toSorted()).toEqual([
      'active_only',
      'activity_codes',
      'agencies',
      'agency_role',
      'award_amount_max',
      'award_amount_min',
      'award_types',
      'date_filters',
      'departments',
      'fiscal_years',
      'funding_mechanisms',
      'match_all_categories',
      'multiyear_only',
      'opportunity_numbers',
      'org_countries',
      'org_match',
      'org_names',
      'org_states',
      'organization_types',
      'pi_profile_ids',
      'project_nums',
      'spending_categories',
      'study_sections',
      'text',
      'text_fields',
      'text_operator',
    ]);
  });
});
