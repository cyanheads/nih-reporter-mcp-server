/**
 * @fileoverview Which organizations, countries, opportunity numbers, and grant numbers no award carries. The
 * source drops such a value in silence, so these rules have to be the source's own.
 * @module tests/mcp-server/tools/project-filters-unmatched.test
 */

import { describe, expect, it } from 'vitest';
import { unmatchedValues } from '@/mcp-server/tools/project-filters.js';
import type { UpstreamProject } from '@/services/reporter/types.js';
import { award } from '../../helpers/award-rows.js';
import { type FilterInput, filtersFrom } from '../../helpers/filters.js';

const unmatched = (input: FilterInput, ...rows: Partial<UpstreamProject>[]) =>
  unmatchedValues(
    filtersFrom(input),
    rows.map((row) => award(row)),
  );

const at = (org_name: string | null): Partial<UpstreamProject> => ({ organization: { org_name } });

/** Whether a row of the organization `filed` is found by `asked`. */
const finds = (asked: string, filed: string, org_match: 'contains' | 'exact' = 'contains') =>
  unmatched({ org_names: [asked], org_match }, at(filed)).length === 0;

describe('org_names by words', () => {
  it.each([
    ['WESTERMOO', 'UNIVERSITY OF WESTERMOOR LAKEHOLLOW'],
    ['ST ISAURA', "ST. ISAURA CHILDREN'S RESEARCH HOSPITAL"],
    ['LAKEHOLLOW WESTERMOOR', 'UNIVERSITY OF WESTERMOOR LAKEHOLLOW'],
    ['university of westermoor', 'UNIVERSITY OF WESTERMOOR LAKEHOLLOW'],
    ['Westermoor', 'westermoor college'],
    ['WESTERMOOR   COLLEGE', 'WESTERMOOR COLLEGE'],
    ['WESTERMOOR COLLEGE', 'WESTERMOOR  COLLEGE'],
    ['HEALTH & SCIENCE', 'WESTERMOOR HEALTH & SCIENCE UNIVERSITY'],
    ['FENNIMUIR', 'FENNIMUIR-MARROWBY RESEARCH INSTITUTE'],
    ['FENNIMUIR-MARR', 'FENNIMUIR-MARROWBY RESEARCH INSTITUTE'],
  ])('finds %j on %j', (asked, filed) => {
    expect(finds(asked, filed)).toBe(true);
  });

  it.each([
    ['ESTERMOOR', 'UNIVERSITY OF WESTERMOOR LAKEHOLLOW'],
    ['MARROWBY', 'FENNIMUIR-MARROWBY RESEARCH INSTITUTE'],
    ['WESTERMOOR HEALTH AND SCIENCE UNIVERSITY', 'WESTERMOOR HEALTH & SCIENCE UNIVERSITY'],
    ['ST. ISAURA', 'ST ISAURA HOSPITAL'],
    ['WESTERMOOR UNIVERSITY', 'WESTERMOOR COLLEGE'],
    ['WESTERMOORS', 'WESTERMOOR COLLEGE'],
  ])('does not find %j on %j', (asked, filed) => {
    expect(finds(asked, filed)).toBe(false);
  });

  it('needs every word on one name, not spread over two', () => {
    const rows = [at('WESTERMOOR COLLEGE'), at('LAKEHOLLOW UNIVERSITY')];
    expect(unmatched({ org_names: ['WESTERMOOR UNIVERSITY'] }, ...rows)).toEqual([
      { filter: 'org_names', value: 'WESTERMOOR UNIVERSITY' },
    ]);
  });
});

describe('org_names as whole names', () => {
  it('ignores case and nothing else', () => {
    expect(finds('Westermoor College', 'WESTERMOOR COLLEGE', 'exact')).toBe(true);
    expect(finds('WESTERMOOR', 'WESTERMOOR COLLEGE', 'exact')).toBe(false);
    expect(finds('COLLEGE WESTERMOOR', 'WESTERMOOR COLLEGE', 'exact')).toBe(false);
  });
});

describe('the other filters without a table', () => {
  it('compares countries and opportunity numbers whole, ignoring case', () => {
    const row = {
      opportunity_number: 'PAR-00-001',
      organization: { org_country: 'NEW ZEALAND' },
    };
    const input = {
      org_countries: ['new zealand', 'ZEALAND', 'CANADA'],
      opportunity_numbers: ['par-00-001', 'PAR-00-00', 'RFA-CA-00-001'],
    };
    expect(unmatched(input, row)).toEqual([
      { filter: 'org_countries', value: 'ZEALAND' },
      { filter: 'org_countries', value: 'CANADA' },
      { filter: 'opportunity_numbers', value: 'PAR-00-00' },
      { filter: 'opportunity_numbers', value: 'RFA-CA-00-001' },
    ]);
  });

  it('compares grant numbers with the core number, never with a longer one', () => {
    const row = { core_project_num: 'R01CA900001', project_num: '5R01CA900001-03' };
    expect(unmatched({ project_nums: ['R01CA900001', 'R01CA900002', 'R01CA90000'] }, row)).toEqual([
      { filter: 'project_nums', value: 'R01CA900002' },
      { filter: 'project_nums', value: 'R01CA90000' },
    ]);
  });
});

describe('a set of rows', () => {
  it('names the one listed organization that has no row', () => {
    const rows = [at('WESTERMOOR COLLEGE'), at('WESTERMOOR COLLEGE'), at('LAKEHOLLOW UNIVERSITY')];
    const org_names = ['WESTERMOOR', 'FENNIMUIR INSTITUTE', 'LAKEHOLLOW'];
    expect(unmatched({ org_names }, ...rows)).toEqual([
      { filter: 'org_names', value: 'FENNIMUIR INSTITUTE' },
    ]);
  });

  it('reports nothing when every value is on some row', () => {
    const rows = [
      {
        ...at('WESTERMOOR COLLEGE'),
        core_project_num: 'R01CA900001',
        opportunity_number: 'PAR-00-001',
      },
      { ...at('LAKEHOLLOW UNIVERSITY'), core_project_num: 'P30CA900010', opportunity_number: null },
    ];
    const input = {
      org_names: ['WESTERMOOR', 'LAKEHOLLOW'],
      opportunity_numbers: ['PAR-00-001'],
      project_nums: ['P30CA900010', 'R01CA900001'],
    };
    expect(unmatched(input, ...rows)).toEqual([]);
  });

  it('reports every value when there are no rows, and nothing for filters with a table', () => {
    const input = {
      agencies: ['NCI'],
      org_names: ['WESTERMOOR'],
      org_states: ['MN'],
      project_nums: ['R01CA900001'],
    };
    expect(unmatched(input)).toEqual([
      { filter: 'org_names', value: 'WESTERMOOR' },
      { filter: 'project_nums', value: 'R01CA900001' },
    ]);
  });

  it('says nothing about names while rows are missing, and is empty when there are none to check', () => {
    expect(unmatchedValues(filtersFrom({ org_names: ['WESTERMOOR'] }), null)).toBeNull();
    expect(unmatchedValues(filtersFrom({ project_nums: ['R01CA900001'] }), null)).toBeNull();
    expect(unmatchedValues(filtersFrom({ agencies: ['NCI'] }), null)).toEqual([]);
  });

  it('reads rows that carry none of these values', () => {
    const bare = { core_project_num: null, opportunity_number: null, organization: null };
    const input = {
      org_names: ['NULL'],
      org_countries: ['NULL'],
      opportunity_numbers: ['NULL'],
    };
    expect(unmatched(input, bare, at(null))).toEqual([
      { filter: 'org_names', value: 'NULL' },
      { filter: 'org_countries', value: 'NULL' },
      { filter: 'opportunity_numbers', value: 'NULL' },
    ]);
  });
});
