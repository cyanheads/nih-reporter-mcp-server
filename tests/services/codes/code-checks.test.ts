/**
 * @fileoverview Values in no bundled table and grant numbers without an activity code, which are looked up at NIH:
 * what is asked, what an answer or a failure is taken to mean, and how the outcome is reported.
 * @module tests/services/codes/code-checks.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { projectRows } from '../../fixtures/source-rows.js';
import { useFakeClock } from '../../helpers/fake-clock.js';
import { type NihReply, pageOf, useFakeNih } from '../../helpers/fake-nih.js';
import { type FilterInput, refusal, resolve } from '../../helpers/filters.js';
import { serve } from '../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

/** NIH holds awards under these codes and under no others. */
const nihHolds = (...codes: string[]) =>
  nih.projects((request) => {
    const asked = JSON.stringify(request.body.criteria);
    const isHeld = codes.some((code) => new RegExp(`\\b${code}\\b`).test(asked));
    return pageOf(isHeld ? projectRows(3) : [], request);
  });

const criteriaSent = () => nih.requests.map(({ body }) => body.criteria);

describe('what is asked', () => {
  it.each<{ criteria: Record<string, unknown>; input: FilterInput; name: string }>([
    { name: 'an agency', input: { agencies: ['zz9'] }, criteria: { agencies: ['ZZ9'] } },
    {
      name: 'an agency as a funder, under the same role',
      input: { agencies: ['ZZ9'], agency_role: 'funding' },
      criteria: { agencies: ['ZZ9'], is_agency_admin: false, is_agency_funding: true },
    },
    {
      name: 'an activity code',
      input: { activity_codes: ['q01'] },
      criteria: { activity_codes: ['Q01'] },
    },
    { name: 'an award type', input: { award_types: ['0x'] }, criteria: { award_types: ['0X'] } },
    {
      name: 'a mechanism',
      input: { funding_mechanisms: ['zq'] },
      criteria: { funding_mechanism: ['ZQ'] },
    },
    {
      name: 'a category id, up to the largest the source reads',
      input: { spending_categories: ['32767', '40'], match_all_categories: true },
      criteria: { spending_categories: { match_all: false, values: [32_767] } },
    },
    {
      name: 'a study section',
      input: { study_sections: ['imgn'] },
      criteria: { full_study_sections: [{ srg_code: 'IMGN' }] },
    },
    { name: 'a state', input: { org_states: ['zz'] }, criteria: { org_states: ['ZZ'] } },
    {
      name: 'a country',
      input: { org_countries: ['atlantis'] },
      criteria: { org_countries: ['ATLANTIS'] },
    },
    {
      name: 'an organization type',
      input: { organization_types: ['schools of tides'] },
      criteria: { organization_type: ['SCHOOLS OF TIDES'] },
    },
    {
      name: 'a department',
      input: { departments: ['tidal studies'] },
      criteria: { dept_types: ['TIDAL STUDIES'] },
    },
  ])('looks up $name as the only criterion, for one row', async ({ criteria, input }) => {
    nih.projects(projectRows(3));
    await resolve({ ...input, text: 'marsh', fiscal_years: [2024], org_names: ['WESTERMOOR'] });
    expect(criteriaSent()).toEqual([criteria]);
    expect(nih.requests[0]?.body).toMatchObject({ limit: 1, offset: 0 });
  });

  it('looks up values one after another, each once the one before is answered', async () => {
    nih.projects((request) => ({ ...pageOf(projectRows(1), request), delayMs: 4000 }));
    await resolve({ activity_codes: ['Q01', 'Q02'], study_sections: ['IMGN'] });
    expect(nih.requests.map(({ atMs }) => atMs)).toEqual([0, 4000, 8000]);
  });

  it('takes five unlisted values, and counts two spellings of one code once', async () => {
    nih.projects(projectRows(1));
    const { filters } = await resolve({
      activity_codes: ['Q01', 'q01', 'Q02'],
      study_sections: ['IMGN', 'Imaginary Studies Study Section[IMGN]', 'TIDE', 'MRSH'],
    });
    expect(nih.requests).toHaveLength(5);
    expect(filters.activity_codes).toEqual(['Q01', 'Q02']);
    expect(filters.study_sections).toEqual(['IMGN', 'TIDE', 'MRSH']);
  });

  it('asks once for a value that a later call gives again', async () => {
    nihHolds('Q01');
    await resolve({ activity_codes: ['Q01'] });
    await resolve({ activity_codes: ['q01'], text: 'marsh' });
    expect(nih.requests).toHaveLength(1);
  });
});

describe('a code with awards', () => {
  it('is used and reported, with nothing to add', async () => {
    nihHolds('Q01');
    const { codeResolution, filters } = await resolve({ activity_codes: ['R01', 'Q01'] });
    expect(filters.activity_codes).toEqual(['R01', 'Q01']);
    expect(codeResolution).toEqual([
      {
        input: 'activity_codes',
        value: 'Q01',
        sent_as: 'Q01',
        status: 'unlisted_confirmed',
        note: null,
      },
    ]);
  });

  it('is reported as given and as sent when it was also respelled', async () => {
    nihHolds('Q01');
    const { codeResolution } = await resolve({ activity_codes: ['q01'], agencies: ['ca'] });
    expect(codeResolution).toEqual([
      expect.objectContaining({ value: 'ca', sent_as: 'NCI', status: 'normalized' }),
      {
        input: 'activity_codes',
        value: 'q01',
        sent_as: 'Q01',
        status: 'unlisted_confirmed',
        note: null,
      },
    ]);
  });
});

describe('a study section', () => {
  it.each([
    ['CIDH', 'CIDH'],
    ['cidh', 'CIDH'],
    ['Imaginary Studies Study Section[IMGN]', 'IMGN'],
    ['Imaginary Studies Study Section [imgn]', 'IMGN'],
    ['ZRG1', 'ZRG1'],
    ['Special Emphasis Panel[ZRG1-EMNR-W(10)B]', 'ZRG1'],
    ['Tides [Old] and Currents Study Section[TIDE]', 'TIDE'],
    // A panel number copied without its brackets.
    ['ZCA1-SRB-K(O2)', 'ZCA1'],
    ['ZRG1 MCST-M (81)', 'ZRG1'],
  ])('reads %j as %s', async (value, sentAs) => {
    nihHolds(sentAs);
    const { codeResolution, filters } = await resolve({ study_sections: [value] });
    expect(filters.study_sections).toEqual([sentAs]);
    expect(codeResolution).toEqual([
      {
        input: 'study_sections',
        value,
        sent_as: sentAs,
        status: 'unlisted_confirmed',
        note: null,
      },
    ]);
  });

  it('is found by what its bracket starts with, whatever the name and the panel number', async () => {
    nih.projects(projectRows(1));
    const upper = fc.constantFrom(...'ABCXYZ0189');
    const code = fc.string({ unit: upper, minLength: 2, maxLength: 5 });
    const name = fc.string({ unit: fc.constantFrom(...'ab ,&-'), maxLength: 12 });
    const panel = fc.constantFrom('', '-SRB-K(O2)', '-EMNR-W(10)B', ' 50', '(01)');
    await fc.assert(
      fc.asyncProperty(name, code, panel, async (title, srgCode, number) => {
        const { filters } = await resolve({ study_sections: [`${title}[${srgCode}${number}]`] });
        expect(filters.study_sections).toEqual([srgCode]);
      }),
      { numRuns: 50 },
    );
  });

  // Reading either one with a pattern that starts over at every character takes half a minute and more, and the
  // whole server stands still meanwhile. The test's time limit is what would tell.
  it.each([
    { name: 'one bracket', value: `[${'A'.repeat(200_000)}` },
    { name: 'a hundred thousand brackets', value: '[A'.repeat(100_000) },
  ])('is read at once however long it is, with $name that never closes', async ({ value }) => {
    nihHolds('IMGN');
    const error = await refusal({ study_sections: [value] });
    expect(error.data).toMatchObject({ reason: 'unknown_code', rejected: [{ value }] });
  });

  it('without awards is refused with a way to find the code, since no table lists them', async () => {
    nihHolds('IMGN');
    const error = await refusal({ study_sections: ['IMGN', 'Tidal Studies'] });
    expect(error.data).toEqual({
      reason: 'unknown_code',
      rejected: [
        {
          input: 'study_sections',
          value: 'Tidal Studies',
          why: expect.stringMatching(/\S/),
          topic: null,
          suggestions: [],
        },
      ],
    });
    expect(error.message).toContain('study_section');
    expect(error.message).toContain('nihreporter_search_projects');
  });
});

describe('a code without awards', () => {
  it('fails the call, though the other code is a good one', async () => {
    nihHolds('NCI');
    const error = await refusal({ agencies: ['NCI', 'ZZZ'] });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toEqual({
      reason: 'unknown_code',
      rejected: [
        {
          input: 'agencies',
          value: 'ZZZ',
          why: expect.stringMatching(/\S/),
          topic: 'ics',
          suggestions: [],
        },
      ],
    });
    expect(criteriaSent()).toEqual([{ agencies: ['ZZZ'] }]);
  });

  it('is listed with every other one of the call, and none that has awards', async () => {
    nihHolds('Q02');
    const error = await refusal({
      activity_codes: ['Q01', 'Q02'],
      agencies: ['ZZZ'],
      departments: ['tidal studies'],
    });
    expect(nih.requests).toHaveLength(4);
    const rejected = error.data?.rejected as { input: string; value: string }[];
    expect(rejected.map(({ input, value }) => `${input} ${value}`).toSorted()).toEqual([
      'activity_codes Q01',
      'agencies ZZZ',
      'departments tidal studies',
    ]);
    for (const { value } of rejected) expect(error.message).toContain(`"${value}"`);
    expect(error.message).not.toContain('Q02');
  });

  it.each([401, 413, 422])(
    'reads nothing into a %i, which is not about the value',
    async (status) => {
      nih.next({ status });
      const error = await refusal({ funding_mechanisms: ['Research'] });
      expect(error.data?.reason).toBe('upstream_rejected');
    },
  );

  it('reads a 400 as unknown and goes on to the next value', async () => {
    nih.next({ status: 400, body: { message: 'Not a valid request.' } });
    nihHolds('IMGN');
    const error = await refusal({ funding_mechanisms: ['Research'], study_sections: ['IMGN'] });
    expect(nih.requests).toHaveLength(2);
    expect(error.data).toEqual({
      reason: 'unknown_code',
      rejected: [
        {
          input: 'funding_mechanisms',
          value: 'Research',
          why: expect.stringMatching(/\S/),
          topic: 'funding_mechanisms',
          suggestions: [
            { code: 'RC', name: 'Research Centers' },
            { code: 'OR', name: 'Other Research-Related' },
            { code: 'IM', name: 'Intramural Research' },
          ],
        },
      ],
    });
  });

  it.each<{ input: FilterInput; name: string; suggestions: unknown[] }>([
    {
      name: 'entries that share its first two characters',
      input: { activity_codes: ['X03'] },
      suggestions: [
        { code: 'X01', name: 'Resource Access Program' },
        { code: 'X02', name: 'Preapplication' },
        { code: 'X06', name: null },
      ],
    },
    {
      name: 'the five closest, of more',
      input: { agencies: ['NC9'] },
      // All open with "NC", so the ones nearest in length come first, in table order where they tie.
      suggestions: ['NCI', 'NCEH', 'NCRR', 'NCIPC', 'NCIRD'].map((code) => ({
        code,
        name: expect.stringMatching(/^National /),
      })),
    },
    {
      name: 'the codes that share the most letters first',
      input: { agencies: ['NIMHH'] },
      suggestions: ['NIMHD', 'NIMH', 'NIOSH', 'NIAAA', 'NIAID'].map((code) => ({
        code,
        name: expect.stringMatching(/^National /),
      })),
    },
    {
      name: 'names without a code of their own',
      input: { departments: ['UROLOGIC'] },
      suggestions: [{ code: 'UROLOGY', name: null }],
    },
    {
      name: 'similar countries when an unrecognized country has no awards',
      input: { org_countries: ['Tanznia'] },
      suggestions: [
        { code: 'TANZANIA U REP', name: 'Tanzania' },
        { code: 'TAIWAN', name: 'Taiwan' },
        { code: 'TAJIKISTAN', name: 'Tajikistan' },
      ],
    },
  ])('comes with $name', async ({ input, suggestions }) => {
    nihHolds();
    const error = await refusal(input);
    expect(error.data?.rejected).toEqual([expect.objectContaining({ suggestions })]);
    for (const { code } of suggestions as { code: string }[]) {
      expect(error.message).toContain(code);
    }
    expect(error.message).toMatch(/Topic: (activity_codes|countries|departments|ics)\b/);
  });

  it('confirms an unlisted territory when NIH holds awards under it', async () => {
    nihHolds('GREENLAND');
    const { codeResolution, filters } = await resolve({ org_countries: ['Greenland'] });
    expect(filters.org_countries).toEqual(['GREENLAND']);
    expect(codeResolution).toEqual([
      {
        input: 'org_countries',
        value: 'Greenland',
        sent_as: 'GREENLAND',
        status: 'unlisted_confirmed',
        note: null,
      },
    ]);
  });
});

describe('a grant number without its activity code', () => {
  /** NIH holds one award-year under each of these numbers. */
  const nihHoldsGrants = (...cores: string[]) =>
    serve(nih, {
      projects: projectRows(cores.length, (index) => ({ core_project_num: cores[index] ?? null })),
    });

  const FILLED =
    'The serial number 90001 was filled to six digits, as 090001. If it had lost a digit, the grant meant is another one.';

  it('is sent as the one grant on record under it', async () => {
    nihHoldsGrants('R01CA900001');
    const { codeResolution, filters } = await resolve({ project_nums: ['ca-900001'] });
    expect(filters.project_nums).toEqual(['R01CA900001']);
    expect(codeResolution).toEqual([
      {
        input: 'project_nums',
        value: 'ca-900001',
        sent_as: 'R01CA900001',
        status: 'unlisted_confirmed',
        note: 'RePORTER holds one grant under CA900001.',
      },
    ]);
  });

  it('is looked up in one request with every other one, after the codes', async () => {
    nihHoldsGrants('R01CA900001', 'P30HL900002');
    nih.next({ body: { meta: { total: 1 }, results: [] } });
    const { filters } = await resolve({
      activity_codes: ['Q01'],
      project_nums: ['CA900001', 'R01CA900003', 'HL900002'],
      text: 'marsh',
    });
    expect(criteriaSent()).toEqual([
      { activity_codes: ['Q01'] },
      { project_nums: ['CA900001', 'HL900002'], exclude_subprojects: true },
    ]);
    expect(filters.project_nums).toEqual(['R01CA900001', 'R01CA900003', 'P30HL900002']);
  });

  it('covers every year of the grant when it names one, and says so', async () => {
    nihHoldsGrants('R01CA900001');
    const { codeResolution, filters } = await resolve({ project_nums: ['CA900001-03'] });
    expect(filters.project_nums).toEqual(['R01CA900001']);
    expect(codeResolution[0]?.note).toBe(
      'RePORTER holds one grant under CA900001. Covers every year of the grant.',
    );
  });

  it('is one grant, however many ways it was given', async () => {
    nihHoldsGrants('R01CA090001');
    const { codeResolution, filters } = await resolve({
      project_nums: ['CA90001', 'NIH CA-090001', 'R01CA090001', 'RO1 CA90001'],
    });
    expect(criteriaSent()).toEqual([{ project_nums: ['CA090001'], exclude_subprojects: true }]);
    expect(filters.project_nums).toEqual(['R01CA090001']);
    expect(
      codeResolution.map(({ note, sent_as, status, value }) => [value, sent_as, status, note]),
    ).toEqual([
      [
        'CA90001',
        'R01CA090001',
        'unlisted_confirmed',
        `RePORTER holds one grant under CA090001. ${FILLED}`,
      ],
      [
        'NIH CA-090001',
        'R01CA090001',
        'unlisted_confirmed',
        'RePORTER holds one grant under CA090001.',
      ],
      [
        'RO1 CA90001',
        'R01CA090001',
        'normalized',
        `The activity code RO1 was read as R01. ${FILLED}`,
      ],
    ]);
  });

  it('stays in the request when nothing is on record under it, and says so', async () => {
    nihHoldsGrants('R01CA900001');
    const { codeResolution, filters } = await resolve({
      project_nums: ['CA90001', 'CA900001', 'CA900009', 'HL900008-02'],
    });
    expect(filters.project_nums).toEqual(['CA090001', 'R01CA900001', 'CA900009', 'HL900008']);
    expect(codeResolution.map(({ note, sent_as, status }) => [sent_as, status, note])).toEqual([
      ['CA090001', 'normalized', `RePORTER holds no grant under CA090001. ${FILLED}`],
      ['R01CA900001', 'unlisted_confirmed', 'RePORTER holds one grant under CA900001.'],
      ['CA900009', 'normalized', 'RePORTER holds no grant under CA900009.'],
      ['HL900008', 'normalized', 'RePORTER holds no grant under HL900008.'],
    ]);
  });

  it('leaves the filter in place when nothing is on record under any of them', async () => {
    nihHoldsGrants('R01CA900001');
    const { filters } = await resolve({ project_nums: ['CA900008', 'CA900009'] });
    expect(filters.project_nums).toEqual(['CA900008', 'CA900009']);
  });

  it('is refused when several grants share it, with every one of them named', async () => {
    nihHoldsGrants('R01CA900001', 'R37CA090001', 'K99HL900002', 'R01CA090001', 'R00HL900002');
    const error = await refusal({
      project_nums: ['CA900001', 'ca90001', 'K99/R00 HL900002-01', 'CA900009'],
    });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toEqual({
      reason: 'ambiguous_identifier',
      ambiguous: [
        { input: 'project_nums', value: 'ca90001', grants: ['R37CA090001', 'R01CA090001'] },
        {
          input: 'project_nums',
          value: 'K99/R00 HL900002-01',
          grants: ['K99HL900002', 'R00HL900002'],
        },
      ],
    });
    expect(error.message).toBe(
      `project_nums "ca90001" could be any of 2 grants: R37CA090001 or R01CA090001. ${FILLED} project_nums "K99/R00 HL900002-01" could be any of 2 grants: K99HL900002 or R00HL900002.`,
    );
  });

  it('is not looked up when another value is refused without a request', async () => {
    const project_nums = ['CA900001'];
    for (const input of [
      { project_nums, agencies: ['CB'] },
      { project_nums, spending_categories: ['98'] },
      { project_nums, activity_codes: ['Q01', 'Q02', 'Q03', 'Q04', 'Q05', 'Q06'] },
      { project_nums: ['CA900001', '10000001'] },
    ]) {
      expect((await refusal(input)).data?.reason).toMatch(
        /^(ambiguous_code|unknown_code|too_many|invalid_id)/,
      );
    }
    expect(nih.requests).toEqual([]);
  });

  it('is not said to have no grant when the lookup fails', async () => {
    nih.projects(() => ({ status: 500 }));
    const error = await refusal({ project_nums: ['CA900001'] });
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'upstream_unavailable' },
    });
  });
});

describe('a failure at NIH while a code is looked up', () => {
  const failures: { code: JsonRpcErrorCode; name: string; reason: string; reply: NihReply }[] = [
    {
      name: 'an outage',
      reply: { status: 500 },
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'upstream_unavailable',
    },
    {
      name: 'a block',
      reply: { status: 403 },
      code: JsonRpcErrorCode.RateLimited,
      reason: 'upstream_refused',
    },
    {
      name: 'an answer in another format',
      reply: { body: { results: [] } },
      code: JsonRpcErrorCode.SerializationError,
      reason: 'unexpected_response',
    },
    {
      name: 'no answer in time',
      reply: { delayMs: Number.POSITIVE_INFINITY },
      code: JsonRpcErrorCode.Timeout,
      reason: 'deadline_exceeded',
    },
  ];

  it.each(failures)('stays $reason for $name', async ({ code, reason, reply }) => {
    nih.projects(() => reply);
    const error = await refusal({ activity_codes: ['Q01'] });
    expect(error).toMatchObject({ code, data: { reason } });
    expect(error.data).not.toHaveProperty('rejected');
  });

  it('wins over a code already found to have no awards', async () => {
    nih.projects((request) =>
      JSON.stringify(request.body.criteria).includes('Q01') ? pageOf([], request) : { status: 500 },
    );
    const error = await refusal({ activity_codes: ['Q01', 'Q02'] });
    expect(error.data?.reason).toBe('upstream_unavailable');
  });
});
