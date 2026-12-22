/**
 * @fileoverview How the project tool finds an award: every way to write one, which award-year it shows, the
 * history it belongs to, the grants beside it, and what it says when there is none.
 * @module tests/mcp-server/tools/definitions/get-project-lookup.test
 */

import { describe, expect, it } from 'vitest';
import { FULL_RECORD, FULL_SOURCE_ROW } from '../../../fixtures/full-project.js';
import { contractYear, grantYear, organization, person } from '../../../fixtures/lookup-rows.js';
import type { SourceProject } from '../../../fixtures/source-rows.js';
import { useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import { getProject } from '../../../helpers/lookup-tools.js';
import { askedOf, serve } from '../../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

const lead = person('Quillon', 'Marrowby', 99_000_001);

/**
 * Three years of one grant, the last of them with a supplement that has the highest appl_id. After the first, it
 * moved to another organization and investigator.
 */
const HISTORY = [
  grantYear(10_200_001, 'R01CA900200', 2021, {
    award_amount: 400_000,
    award_type: '1',
    organization: organization('WESTERMOOR COLLEGE', '9900002'),
    principal_investigators: [
      person('Quillon', 'Marrowby', 99_000_001, { isContact: false }),
      person('Wren', 'Tolliver', 99_000_002),
    ],
    project_num: '1R01CA900200-01',
  }),
  grantYear(10_200_002, 'R01CA900200', 2022, {
    award_amount: null,
    principal_investigators: [lead],
    project_num: '5R01CA900200-02',
  }),
  grantYear(10_200_003, 'R01CA900200', 2023, {
    award_amount: 410_000,
    principal_investigators: [lead],
    project_num: '5R01CA900200-03',
  }),
  grantYear(10_200_009, 'R01CA900200', 2023, {
    award_amount: 50_000,
    award_type: '3',
    is_active: true,
    principal_investigators: [lead],
    project_num: '3R01CA900200-03S1',
  }),
];

/** A grant of another institute with the same serial number, which no lookup may bring in. */
const STRANGER = grantYear(10_290_000, 'R01HL900200', 2024);

const MISS = (value: string) =>
  `RePORTER holds no record for ${value}. It doesn't say whether the number was never assigned, never funded, or mistyped. Check the number, or search by title or investigator with nihreporter_search_projects.`;

describe('a grant', () => {
  it.each([
    { input: 'R01CA900200', match: 'latest', shown: 10_200_003 },
    { input: ' r01-ca-900200 ', match: 'latest', shown: 10_200_003 },
    { input: '5R01CA900200', match: 'latest', shown: 10_200_003 },
    { input: '1R01CA900200-01', match: 'exact', shown: 10_200_001 },
    { input: '5 r01 ca900200-2', match: 'exact', shown: 10_200_002 },
    { input: 'R01CA900200-01', match: 'exact', shown: 10_200_001 },
    { input: 'R01CA900200-03', match: 'exact', shown: 10_200_003 },
    { input: '3R01CA900200-03S1', match: 'exact', shown: 10_200_009 },
    { input: 'R01CA900200-03S1', match: 'exact', shown: 10_200_009 },
  ])('written as "$input" shows $shown as $match', async ({ input, match, shown }) => {
    serve(nih, { projects: [...HISTORY, STRANGER] });
    const { found, guidance, project, query, record_match } = await getProject(input);
    expect({ found, guidance, record_match }).toEqual({
      found: true,
      guidance: null,
      record_match: match,
    });
    expect(project?.appl_id).toBe(shown);
    expect(query).toEqual({ input: input.trim(), kind: 'grant', resolved_as: 'R01CA900200' });
  });

  it.each(['R01CA900200-09', '4R01CA900200-03', 'R01CA900200-03S2'])(
    'shows the latest award and says so when %s is not on record',
    async (input) => {
      serve(nih, { projects: HISTORY });
      const { found, guidance, project, record_match } = await getProject(input);
      expect({ found, record_match, shown: project?.appl_id }).toEqual({
        found: true,
        record_match: 'latest',
        shown: 10_200_003,
      });
      expect(guidance).toBe(
        `RePORTER holds no award numbered ${input}, so the latest award of R01CA900200 is shown. funding_history lists the others.`,
      );
    },
  );

  it('prefers the later of two base awards in one year, and a supplement only when nothing else is left', async () => {
    const [first, , base, supplement] = HISTORY as [
      SourceProject,
      SourceProject,
      SourceProject,
      SourceProject,
    ];
    const moved = grantYear(10_200_005, 'R01CA900200', 2023, {
      award_type: '7',
      project_num: '7R01CA900200-04',
    });
    serve(nih, { projects: [first, base, moved, supplement] });
    expect((await getProject('R01CA900200')).project?.appl_id).toBe(10_200_005);
  });

  it('shows the supplement of a later year over the base award of an earlier one', async () => {
    const later = grantYear(10_200_010, 'R01CA900200', 2024, {
      award_type: '3',
      project_num: '3R01CA900200-03S2',
    });
    serve(nih, { projects: [...HISTORY, later] });
    expect((await getProject('R01CA900200')).project?.appl_id).toBe(10_200_010);
  });

  it('lists every award-year newest first and totals them', async () => {
    serve(nih, {
      projects: [
        ...HISTORY,
        STRANGER,
        // The amount of a subproject is inside its parent's, so it is in neither the list nor the sum.
        grantYear(10_200_020, 'R01CA900200', 2023, {
          award_amount: 9_999_999,
          subproject_id: '7001',
        }),
      ],
    });
    const { funding_history, project, totals, truncated } = await getProject('R01CA900200', {
      include_publications: false,
    });
    expect(funding_history).toEqual([
      {
        fiscal_year: 2023,
        appl_id: 10_200_009,
        project_num: '3R01CA900200-03S1',
        award_type: '3',
        award_amount: 50_000,
        is_active: true,
        budget_start: '2023-12-01',
        budget_end: '2024-11-30',
        organization: 'NORTH LAKEHOLLOW STATE UNIVERSITY',
        contact_pi: 'Quillon Marrowby',
      },
      {
        fiscal_year: 2023,
        appl_id: 10_200_003,
        project_num: '5R01CA900200-03',
        award_type: '5',
        award_amount: 410_000,
        is_active: false,
        budget_start: '2023-12-01',
        budget_end: '2024-11-30',
        organization: 'NORTH LAKEHOLLOW STATE UNIVERSITY',
        contact_pi: 'Quillon Marrowby',
      },
      {
        fiscal_year: 2022,
        appl_id: 10_200_002,
        project_num: '5R01CA900200-02',
        award_type: '5',
        award_amount: null,
        is_active: false,
        budget_start: '2023-12-01',
        budget_end: '2024-11-30',
        organization: 'NORTH LAKEHOLLOW STATE UNIVERSITY',
        contact_pi: 'Quillon Marrowby',
      },
      {
        fiscal_year: 2021,
        appl_id: 10_200_001,
        project_num: '1R01CA900200-01',
        award_type: '1',
        award_amount: 400_000,
        is_active: false,
        budget_start: '2023-12-01',
        budget_end: '2024-11-30',
        organization: 'WESTERMOOR COLLEGE',
        contact_pi: 'Wren Tolliver',
      },
    ]);
    // 400,000 + 410,000 + 50,000, and the middle one of the three.
    expect(totals).toEqual({
      award_years: 4,
      subprojects_counted: 0,
      projects: 1,
      total_award_amount: 860_000,
      award_years_without_amount: 1,
      median_award_amount: 400_000,
      active_award_years: 1,
      active_award_amount: 50_000,
      first_fiscal_year: 2021,
      last_fiscal_year: 2023,
    });
    expect(project?.award_amount).toBe(410_000);
    expect(truncated).toBe(false);
  });

  it('returns every field of the award it shows', async () => {
    serve(nih, { projects: [{ ...FULL_SOURCE_ROW, subproject_id: null }] });
    const { project, text } = await getProject('P30AG900077', { include_publications: false });
    expect(project).toEqual({ ...FULL_RECORD, subproject_id: null });
    expect(text).toContain('> A paragraph of its own.');
  });

  it('reads an award that is nothing but an id and a year as one with nothing reported', async () => {
    nih.projects(() => ({
      body: { meta: { total: 1 }, results: [{ appl_id: 10_200_777, fiscal_year: 1986 }] },
    }));
    const { funding_history, project, query, text, totals } = await getProject('10200777');
    const { appl_id, fiscal_year, ...rest } = project ?? {};
    expect({ appl_id, fiscal_year }).toEqual({ appl_id: 10_200_777, fiscal_year: 1986 });
    expect(new Set(Object.values(rest))).toEqual(new Set([null]));
    expect(query.resolved_as).toBeNull();
    expect(funding_history).toHaveLength(1);
    expect(totals).toMatchObject({
      award_years: 1,
      award_years_without_amount: 1,
      total_award_amount: null,
    });
    expect(text).not.toMatch(/\bnull\b|undefined|\$0/);
  });
});

describe('an application id', () => {
  it.each([
    '10200002',
    'https://reporter.nih.gov/project-details/10200002',
    'reporter.nih.gov/project-details/10200002',
  ])('given as %s shows that award-year inside the history of its grant', async (input) => {
    serve(nih, { projects: HISTORY });
    const answer = await getProject(input);
    expect(answer).toMatchObject({
      found: true,
      guidance: null,
      query: { input, kind: 'appl_id', resolved_as: 'R01CA900200' },
      record_match: 'exact',
      project: { appl_id: 10_200_002, project_num: '5R01CA900200-02' },
      totals: { award_years: 4, total_award_amount: 860_000 },
    });
    expect(answer.funding_history).toHaveLength(4);
  });

  it("of a subproject shows it with its parent's history and totals", async () => {
    const parent = grantYear(10_210_001, 'P30CA900210', 2022, { award_amount: 2_000_000 });
    const earlier = grantYear(10_210_000, 'P30CA900210', 2021, { award_amount: 1_500_000 });
    const core = grantYear(10_210_050, 'P30CA900210', 2022, {
      award_amount: 300_000,
      project_title: 'The imaging core',
      subproject_id: '5001',
    });
    serve(nih, { projects: [earlier, parent, core] });
    const { funding_history, guidance, project, query, record_match, totals } =
      await getProject('10210050');
    expect(project).toMatchObject({
      appl_id: 10_210_050,
      award_amount: 300_000,
      subproject_id: '5001',
      title: 'The imaging core',
    });
    expect(record_match).toBe('exact');
    expect(query.resolved_as).toBe('P30CA900210');
    expect(funding_history.map(({ appl_id }) => appl_id)).toEqual([10_210_001, 10_210_000]);
    expect(totals).toMatchObject({ award_years: 2, total_award_amount: 3_500_000 });
    expect(guidance).toBe(
      "This appl_id is one subproject of a larger award. The history and totals are the parent award's, whose amounts already cover its subprojects.",
    );
  });

  it('of a subproject whose parent is not on record has no history and no totals', async () => {
    const orphan = grantYear(10_210_051, 'P30CA900211', 2022, {
      award_amount: 300_000,
      subproject_id: '5001',
    });
    serve(nih, { projects: [orphan] });
    const { found, funding_history, guidance, project, text, totals } =
      await getProject('10210051');
    expect({ found, funding_history, totals }).toEqual({
      found: true,
      funding_history: [],
      totals: null,
    });
    expect(project?.award_amount).toBe(300_000);
    expect(guidance).toMatch(/one subproject of a larger award.*no record of.*P30CA900211/);
    expect(text).toMatch(/### Totals over the funding history\n\nNone\./);
  });

  it('with no record is a miss after one request', async () => {
    serve(nih, { projects: HISTORY });
    const answer = await getProject('19999999');
    expect(answer).toMatchObject({
      found: false,
      guidance: MISS('19999999'),
      query: { input: '19999999', kind: 'appl_id', resolved_as: null },
      record_match: null,
      project: null,
      funding_history: [],
      totals: null,
      related_projects: [],
      subprojects: null,
      publications: null,
      truncated: false,
    });
    expect(nih.requests).toHaveLength(1);
  });
});

describe('grants with the same serial number', () => {
  const colleague = person('Teofil', 'Umberlisk', 99_000_002);
  const related = [
    grantYear(10_200_100, 'K99CA900200', 2018, { principal_investigators: [lead] }),
    grantYear(10_200_101, 'R37CA900200', 2025, {
      principal_investigators: [colleague, { ...lead, is_contact_pi: false }],
      project_title: 'The same question, extended',
    }),
    grantYear(10_200_102, 'R37CA900200', 2024, { principal_investigators: [colleague] }),
    grantYear(10_200_103, 'U01CA900200', 1999, {
      principal_investigators: [person('Sunniva', 'Orrick', 99_000_003)],
    }),
    grantYear(10_200_104, 'P01CA900200', 1990, {
      principal_investigators: [person('Ambrose', 'Tilliver', null)],
    }),
  ];

  it('are listed apart from the history, with what they share', async () => {
    serve(nih, { projects: [...HISTORY, ...related] });
    const answer = await getProject('R01CA900200');
    expect(answer.related_projects).toEqual([
      {
        core_project_num: 'R37CA900200',
        activity_code: 'R37',
        title: 'The same question, extended',
        contact_pi: 'Teofil Umberlisk',
        first_fiscal_year: 2024,
        last_fiscal_year: 2025,
        shares_investigator: true,
      },
      {
        core_project_num: 'K99CA900200',
        activity_code: 'K99',
        title: 'K99CA900200 in 2018',
        contact_pi: 'Quillon Marrowby',
        first_fiscal_year: 2018,
        last_fiscal_year: 2018,
        shares_investigator: true,
      },
      {
        core_project_num: 'U01CA900200',
        activity_code: 'U01',
        title: 'U01CA900200 in 1999',
        contact_pi: 'Sunniva Orrick',
        first_fiscal_year: 1999,
        last_fiscal_year: 1999,
        shares_investigator: false,
      },
      {
        core_project_num: 'P01CA900200',
        activity_code: 'P01',
        title: 'P01CA900200 in 1990',
        contact_pi: 'Ambrose Tilliver',
        first_fiscal_year: 1990,
        last_fiscal_year: 1990,
        shares_investigator: null,
      },
    ]);
    expect(answer.funding_history).toHaveLength(4);
    expect(answer.totals).toMatchObject({ award_years: 4, total_award_amount: 860_000 });
    expect(answer.guidance).toContain('R37CA900200 and K99CA900200');
    expect(answer.guidance).not.toMatch(/U01CA900200|P01CA900200/);
  });

  it('come with a way to total them when one shares an investigator', async () => {
    serve(nih, { projects: [...HISTORY, related[0] as SourceProject] });
    expect((await getProject('R01CA900200')).guidance).toBe(
      'K99CA900200 has the same institute and serial number and an investigator in common, so it is probably the same grant under another activity code. This history leaves it out. To total them together, call nihreporter_analyze_funding with both in project_nums.',
    );
  });

  it('bring no guidance when none shares an investigator', async () => {
    serve(nih, { projects: [...HISTORY, related[3] as SourceProject] });
    const { guidance, related_projects } = await getProject('R01CA900200');
    expect(related_projects).toHaveLength(1);
    expect(guidance).toBeNull();
  });

  it('cannot be compared when this grant names nobody with a profile id', async () => {
    const anonymous = HISTORY.map((row) => ({ ...row, principal_investigators: null }));
    serve(nih, { projects: [...anonymous, related[0] as SourceProject] });
    const { guidance, related_projects } = await getProject('R01CA900200');
    expect(related_projects.map((item) => item.shares_investigator)).toEqual([null]);
    expect(guidance).toBeNull();
  });

  it('are what a wrong activity code finds', async () => {
    serve(nih, { projects: HISTORY });
    const answer = await getProject('R21CA900200');
    expect(answer).toMatchObject({
      found: false,
      query: { input: 'R21CA900200', kind: 'grant', resolved_as: 'R21CA900200' },
      record_match: null,
      project: null,
      funding_history: [],
      totals: null,
      subprojects: null,
      publications: null,
      truncated: false,
    });
    expect(answer.related_projects).toEqual([
      expect.objectContaining({
        core_project_num: 'R01CA900200',
        first_fiscal_year: 2021,
        last_fiscal_year: 2023,
        shares_investigator: null,
      }),
    ]);
    expect(answer.guidance).toContain(MISS('R21CA900200'));
    expect(answer.guidance).toContain('related_projects');
    expect(nih.requests).toHaveLength(1);
  });

  it('are absent from a miss that has none', async () => {
    serve(nih, { projects: [STRANGER] });
    const answer = await getProject('R21CA900200');
    expect(answer.guidance).toBe(MISS('R21CA900200'));
    expect(answer.related_projects).toEqual([]);
  });
});

describe('a contract', () => {
  const NUMBER = 'HHSP233299900059I/ HHSP23337010T';
  const orders = [
    contractYear(10_300_001, NUMBER, 2018, { award_amount: 75_000 }),
    contractYear(10_300_002, NUMBER, 2019, { award_amount: 25_000 }),
    // Another order under the same contract, and an unrelated one with the same "core" number.
    contractYear(10_300_003, 'HHSP233299900059I/ HHSP23337099T', 2020),
    contractYear(10_300_004, 'HHSP233299900777C', 2021),
  ];

  it.each([NUMBER, 'HHSP233299900059I/HHSP23337010T', ' hhsp233299900059i/hhsp23337010t'])(
    'on file with a space inside is found as "%s"',
    async (input) => {
      serve(nih, { projects: orders });
      const answer = await getProject(input);
      expect(answer).toMatchObject({
        found: true,
        query: { kind: 'other' },
        record_match: 'exact',
        project: { appl_id: 10_300_002, project_num: NUMBER },
        totals: { award_years: 2, projects: 1, total_award_amount: 100_000 },
        related_projects: [],
        publications: { total_links: null, reachable_links: null, pmids: [], next_offset: null },
        truncated: false,
      });
      expect(answer.funding_history.map(({ appl_id }) => appl_id)).toEqual([
        10_300_002, 10_300_001,
      ]);
      expect(askedOf(nih).map(({ criteria, from }) => [from, criteria])).toEqual([
        ['projects', { project_nums: ['HHSP233299900059I'], exclude_subprojects: true }],
        ['projects', { appl_ids: [10_300_002] }],
      ]);
    },
  );

  it('says why it lists no articles', async () => {
    serve(nih, { projects: orders });
    const { guidance, text } = await getProject(NUMBER);
    expect(guidance).toMatch(
      /article links by core project number.*none are listed for HHSP2332999/,
    );
    expect(text).toContain('**Total links:** not reported');
  });

  it('says nothing about articles when none were asked for', async () => {
    serve(nih, { projects: orders });
    const { guidance, publications } = await getProject(NUMBER, { include_publications: false });
    expect(publications).toBeNull();
    expect(guidance).toBeNull();
  });

  it('is found by its appl_id with the history of its exact number', async () => {
    serve(nih, { projects: orders });
    const answer = await getProject('10300001');
    expect(answer.query).toEqual({ input: '10300001', kind: 'appl_id', resolved_as: NUMBER });
    expect(answer.project?.appl_id).toBe(10_300_001);
    expect(answer.funding_history).toHaveLength(2);
    expect(answer.related_projects).toEqual([]);
  });

  it('that opens more numbers than can be read is not said to be missing', async () => {
    const siblings = Array.from({ length: 2001 }, (_, index) =>
      contractYear(10_320_000 + index, `75N93099D${String(index).padStart(5, '0')}`, 2020),
    );
    serve(nih, { projects: siblings });
    const { found, guidance } = await getProject('75N93099D');
    expect(found).toBe(false);
    expect(guidance).not.toMatch(/No award was found/);
    expect(guidance).toMatch(
      /2,?001 award-years.*too many to look through.*"75N93099D00499".*Send one of those whole/,
    );
  });

  it('cut short is a miss that names five of the numbers it opens', async () => {
    const siblings = Array.from({ length: 7 }, (_, index) =>
      contractYear(10_310_000 + index, `75N93099D0000${index}`, 2015 + index),
    );
    // A second year of the newest one, which must not be named twice.
    siblings.push(contractYear(10_310_007, '75N93099D00006', 2022));
    serve(nih, { projects: siblings });
    const answer = await getProject('75N93099D');
    expect(answer).toMatchObject({
      found: false,
      query: { input: '75N93099D', kind: 'other', resolved_as: '75N93099D' },
      project: null,
      totals: null,
      related_projects: [],
      publications: null,
    });
    expect(answer.guidance).toContain('8 award-years');
    const named = answer.guidance?.match(/75N93099D\d+/g);
    expect(named).toEqual([
      '75N93099D00006',
      '75N93099D00005',
      '75N93099D00004',
      '75N93099D00003',
      '75N93099D00002',
    ]);
  });

  it('that nothing resembles is a plain miss', async () => {
    serve(nih, { projects: orders });
    const answer = await getProject('75N99999D00001');
    expect(answer.found).toBe(false);
    expect(answer.guidance).toBe(MISS('75N99999D00001'));
  });
});

describe('an award that is gone by the time it is read', () => {
  it('is an outage and not a miss', async () => {
    serve(nih, { projects: HISTORY });
    nih.next(
      {
        body: {
          meta: { total: 1 },
          results: [{ appl_id: 10_200_003, core_project_num: 'R01CA900200', fiscal_year: 2023 }],
        },
      },
      { body: { meta: { total: 0 }, results: [] } },
    );
    await expect(getProject('R01CA900200')).rejects.toThrow('upstream_unavailable');
  });
});
