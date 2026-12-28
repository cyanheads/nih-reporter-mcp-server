/**
 * @fileoverview How the project tool finds an award: every way to write one, which award-year it shows, the
 * history it belongs to, the grants beside it, and what it says when there is none.
 * @module tests/mcp-server/tools/definitions/get-project-lookup.test
 */

import { describe, expect, it } from 'vitest';
import { FULL_RECORD, FULL_SOURCE_ROW } from '../../../fixtures/full-project.js';
import { contractYear, grantYear, organization, person } from '../../../fixtures/lookup-rows.js';
import { publicationRow, type SourceProject } from '../../../fixtures/source-rows.js';
import { useFakeClock } from '../../../helpers/fake-clock.js';
import { pageOf, useFakeNih } from '../../../helpers/fake-nih.js';
import { getProject } from '../../../helpers/lookup-tools.js';
import { askedOf, serve } from '../../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

const lead = person('Quillon', 'Marrowby', 99_000_001);

/**
 * Three years of one grant, the last of them with a supplement that has the highest appl_id. The first is a
 * multi-year award. After it, the grant moved to another organization and investigator.
 */
const HISTORY = [
  grantYear(10_200_001, 'R01CA900200', 2021, {
    award_amount: 400_000,
    award_type: '1',
    multiyear_award_flag: 'Y',
    organization: organization('WESTERMOOR COLLEGE', '9900002'),
    principal_investigators: [
      person('Quillon', 'Marrowby', 99_000_001, { isContact: false }),
      person('Wren', 'Tolliver', 99_000_002),
    ],
    project_num: '1R01CA900200-01',
  }),
  grantYear(10_200_002, 'R01CA900200', 2022, {
    award_amount: null,
    multiyear_award_flag: null,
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
    const { funding_history, history_total, project, text, totals, truncated } = await getProject(
      'R01CA900200',
      { include_publications: false },
    );
    expect(history_total).toBe(4);
    expect(text).toContain('4 of 4 shown.');
    expect(funding_history).toEqual([
      {
        fiscal_year: 2023,
        appl_id: 10_200_009,
        project_num: '3R01CA900200-03S1',
        award_type: '3',
        award_amount: 50_000,
        is_multiyear: false,
        is_active: true,
        budget_start: '2023-12-01',
        budget_end: '2024-11-30',
        project_end: '2026-11-30',
        organization: 'NORTH LAKEHOLLOW STATE UNIVERSITY',
        contact_pi: 'Quillon Marrowby',
      },
      {
        fiscal_year: 2023,
        appl_id: 10_200_003,
        project_num: '5R01CA900200-03',
        award_type: '5',
        award_amount: 410_000,
        is_multiyear: false,
        is_active: false,
        budget_start: '2023-12-01',
        budget_end: '2024-11-30',
        project_end: '2026-11-30',
        organization: 'NORTH LAKEHOLLOW STATE UNIVERSITY',
        contact_pi: 'Quillon Marrowby',
      },
      {
        fiscal_year: 2022,
        appl_id: 10_200_002,
        project_num: '5R01CA900200-02',
        award_type: '5',
        award_amount: null,
        is_multiyear: null,
        is_active: false,
        budget_start: '2023-12-01',
        budget_end: '2024-11-30',
        project_end: '2026-11-30',
        organization: 'NORTH LAKEHOLLOW STATE UNIVERSITY',
        contact_pi: 'Quillon Marrowby',
      },
      {
        fiscal_year: 2021,
        appl_id: 10_200_001,
        project_num: '1R01CA900200-01',
        award_type: '1',
        award_amount: 400_000,
        is_multiyear: true,
        is_active: false,
        budget_start: '2023-12-01',
        budget_end: '2024-11-30',
        project_end: '2026-11-30',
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
      award_amount_spread: { min: 50_000, p25: 225_000, p75: 405_000, max: 410_000 },
      multiyear_award_years: 1,
      multiyear_award_amount: 400_000,
      multiyear_unknown_award_years: 1,
      active_award_years: 1,
      active_award_amount: 50_000,
      first_fiscal_year: 2021,
      last_fiscal_year: 2023,
    });
    expect(project?.award_amount).toBe(410_000);
    expect(truncated).toBe(false);
  });

  it('marks the multi-year awards among its years in fields and adds no remark on them', async () => {
    serve(nih, {
      projects: [
        grantYear(10_200_030, 'R01EY900230', 2026, {
          award_amount: 898_334,
          budget_end: '2030-09-29T00:00:00',
          budget_start: '2026-09-30T00:00:00',
          multiyear_award_flag: 'Y',
          project_num: '1R01EY900230-01',
        }),
      ],
    });
    const answer = await getProject('1R01EY900230-01');
    expect(answer).toMatchObject({
      guidance: null,
      project: { budget_end: '2030-09-29', budget_start: '2026-09-30', is_multiyear: true },
      totals: { multiyear_award_amount: 898_334, multiyear_award_years: 1 },
    });
    expect(answer.notice).toBeUndefined();
    const [header = [], , row = []] = answer.text
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map((line) => line.split('|').map((part) => part.trim()));
    expect(row[header.indexOf('Multiyear')]).toBe('yes');
    expect(answer.text).toContain('**Multiyear award:** yes');
  });

  it('shows each award-year project_end in funding_history and the markdown table so a shortened end is visible', async () => {
    serve(nih, {
      projects: [
        grantYear(10_775_581, 'R01ES035723', 2024, {
          award_amount: 387_661,
          award_type: '1',
          organization: organization('NORTHWESTERN UNIVERSITY', '9900010'),
          project_end_date: '2028-10-31T00:00:00',
          project_num: '1R01ES035723-01',
        }),
        grantYear(11_013_884, 'R01ES035723', 2025, {
          award_amount: 15_000,
          award_type: '5',
          organization: organization('NORTHWESTERN UNIVERSITY', '9900010'),
          project_end_date: '2025-05-30T00:00:00',
          project_num: '5R01ES035723-02',
        }),
        grantYear(11_357_510, 'R01ES035723', 2025, {
          award_amount: 372_660,
          award_type: '7',
          organization: organization('H. LEE MOFFITT CANCER CTR & RES INST', '9900011'),
          project_end_date: '2028-10-31T00:00:00',
          project_num: '7R01ES035723-03',
        }),
      ],
    });
    const { funding_history, text } = await getProject('R01ES035723', {
      include_publications: false,
    });
    expect(funding_history.map(({ appl_id, project_end }) => ({ appl_id, project_end }))).toEqual([
      { appl_id: 11_357_510, project_end: '2028-10-31' },
      { appl_id: 11_013_884, project_end: '2025-05-30' },
      { appl_id: 10_775_581, project_end: '2028-10-31' },
    ]);
    const [header = [], , ...rows] = text
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map((line) => line.split('|').map((part) => part.trim()));
    expect(header.indexOf('Project end')).toBe(header.indexOf('Budget end') + 1);
    expect(header).toContain('Budget period active');
    expect(header).not.toContain('Active');
    expect(text).toContain('**Budget period active:**');
    expect(text).not.toContain('**Active:**');
    expect(text).toContain('**Active award-years:**');
    expect(text).toContain('**Active award amount:**');
    const col = header.indexOf('Project end');
    expect(rows.map((cells) => cells[col])).toEqual(['2028-10-31', '2025-05-30', '2028-10-31']);
  });

  it('keeps a missing project_end null in funding_history and renders not reported in the table', async () => {
    serve(nih, {
      projects: [
        grantYear(10_775_900, 'R01ES035724', 1986, {
          project_end_date: null,
          project_num: '1R01ES035724-01',
        }),
      ],
    });
    const { funding_history, text } = await getProject('R01ES035724', {
      include_publications: false,
    });
    expect(funding_history[0]?.project_end).toBeNull();
    const [header = [], , row = []] = text
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map((line) => line.split('|').map((part) => part.trim()));
    expect(row[header.indexOf('Project end')]).toBe('not reported');
    expect(text).not.toMatch(/\bnull\b|undefined/);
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

describe('a grant number as papers write it', () => {
  const FILLED =
    'The serial number 90230 was filled to six digits, as 090230. If it had lost a digit, the grant meant is another one.';
  const CENTER = [
    grantYear(10_201_001, 'P30CA090230', 2020, { project_num: '2P30CA090230-05A1' }),
    grantYear(10_201_002, 'P30CA090230', 2021, { project_num: '5P30CA090230-06' }),
  ];

  it.each([
    { input: 'CA900200', match: 'latest', shown: 10_200_003 },
    { input: 'NIH grant no. CA-900200', match: 'latest', shown: 10_200_003 },
    { input: 'CA900200 to T.L.', match: 'latest', shown: 10_200_003 },
    { input: 'CA900200-01', match: 'exact', shown: 10_200_001 },
    { input: 'NCI CA900200-3S1', match: 'exact', shown: 10_200_009 },
    { input: 'K99/R00 CA900200-02', match: 'exact', shown: 10_200_002 },
  ])(
    'without its activity code, "$input" shows $shown as $match',
    async ({ input, match, shown }) => {
      serve(nih, { projects: [...HISTORY, STRANGER] });
      const answer = await getProject(input);
      expect(answer).toMatchObject({
        found: true,
        guidance: null,
        query: { input, kind: 'short', resolved_as: 'R01CA900200' },
        record_match: match,
        project: { appl_id: shown },
        related_projects: [],
        totals: { award_years: 4, total_award_amount: 860_000 },
      });
      // The history tells which grant it is, so the lookup costs no request of its own.
      expect(askedOf(nih).map(({ criteria }) => criteria)).toEqual([
        { project_nums: ['CA900200'], exclude_subprojects: true },
        { appl_ids: [shown] },
        { core_project_nums: ['R01CA900200'] },
      ]);
    },
  );

  it.each([
    { input: 'NIH R01CA900200', guidance: null },
    { input: 'R01CA900200 (NCI) to T.L.', guidance: null },
    { input: 'RO1 CA900200', guidance: 'The activity code RO1 was read as R01.' },
    { input: 'R01CA9OO200', guidance: 'The serial number 9OO200 was read as 900200.' },
  ])('with its activity code, "$input" is read as a grant', async ({ guidance, input }) => {
    serve(nih, { projects: HISTORY });
    expect(await getProject(input)).toMatchObject({
      found: true,
      guidance,
      query: { input, kind: 'grant', resolved_as: 'R01CA900200' },
      project: { appl_id: 10_200_003 },
    });
  });

  it.each([
    { input: 'P30 CA90230', kind: 'grant', match: 'latest', shown: 10_201_002 },
    { input: 'CA90230', kind: 'short', match: 'latest', shown: 10_201_002 },
    { input: 'NIH CA-90230-05A1', kind: 'short', match: 'exact', shown: 10_201_001 },
  ])('"$input" is found with its zeros filled in, and says so', async (expected) => {
    serve(nih, { projects: CENTER });
    const { guidance, project, query, record_match, text } = await getProject(expected.input);
    expect(query).toEqual({
      input: expected.input,
      kind: expected.kind,
      resolved_as: 'P30CA090230',
    });
    expect([record_match, project?.appl_id]).toEqual([expected.match, expected.shown]);
    expect(guidance).toBe(FILLED);
    expect(text).toContain(FILLED);
  });

  it('shows the latest award when the year is not on record, and says both things', async () => {
    serve(nih, { projects: CENTER });
    const { guidance, record_match } = await getProject('CA90230-09');
    expect(record_match).toBe('latest');
    expect(guidance).toBe(
      `${FILLED} RePORTER holds no award numbered CA090230-09, so the latest award of P30CA090230 is shown. funding_history lists the others.`,
    );
  });

  it.each([
    { input: 'CA90231', kind: 'short', resolved_as: 'CA090231' },
    { input: 'P30 CA90231', kind: 'grant', resolved_as: 'P30CA090231' },
  ])('is a miss when no grant has it, and still says what was read: "$input"', async (expected) => {
    serve(nih, { projects: CENTER });
    const answer = await getProject(expected.input);
    expect(answer).toMatchObject({
      found: false,
      query: expected,
      record_match: null,
      project: null,
      funding_history: [],
      totals: null,
      related_projects: [],
      publications: null,
    });
    expect(answer.guidance).toBe(
      `The serial number 90231 was filled to six digits, as 090231. If it had lost a digit, the grant meant is another one. ${MISS(expected.input)}`,
    );
    expect(nih.requests).toHaveLength(1);
  });

  it.each(['CA900200', 'CA900200-01', 'K99/R00CA900200'])(
    'picks none of the grants that share it: "%s"',
    async (input) => {
      const career = grantYear(10_200_100, 'K99CA900200', 2018, {
        principal_investigators: [lead],
        project_title: 'The first years of it',
      });
      serve(nih, { projects: [career, ...HISTORY] });
      const answer = await getProject(input);
      expect(answer).toMatchObject({
        found: false,
        query: { input, kind: 'short', resolved_as: null },
        record_match: null,
        project: null,
        funding_history: [],
        totals: null,
        subprojects: null,
        publications: null,
        truncated: false,
      });
      expect(answer.related_projects).toEqual([
        {
          core_project_num: 'R01CA900200',
          activity_code: 'R01',
          title: 'R01CA900200 in 2023',
          contact_pi: 'Quillon Marrowby',
          first_fiscal_year: 2021,
          last_fiscal_year: 2023,
          shares_investigator: null,
        },
        {
          core_project_num: 'K99CA900200',
          activity_code: 'K99',
          title: 'The first years of it',
          contact_pi: 'Quillon Marrowby',
          first_fiscal_year: 2018,
          last_fiscal_year: 2018,
          shares_investigator: null,
        },
      ]);
      const says =
        '2 grants have the number CA900200: R01CA900200 and K99CA900200. related_projects says what each one is. Send the one you mean whole. To total them together, call nihreporter_analyze_funding with all of them in project_nums.';
      expect(answer.guidance).toBe(says);
      expect(answer.text).toContain(says);
      expect(nih.requests).toHaveLength(1);
    },
  );

  it('says what was filled in when several grants share it too', async () => {
    serve(nih, { projects: [...CENTER, grantYear(10_201_009, 'R37CA090230', 2009)] });
    const { guidance } = await getProject('CA90230');
    expect(guidance).toMatch(
      /^The serial number 90230 was filled .* 2 grants have the number CA090230: /,
    );
  });
});

describe('an older contract numbered like a grant', () => {
  const NUMBER = 'N01HC900159';
  // Its years are numbered in two ways, one of them with the three numbers of a contract.
  const years = [
    contractYear(10_330_001, `${NUMBER}-000`, 1997, { award_amount: 100 }),
    contractYear(10_330_002, `${NUMBER}-001`, 1998, { award_amount: 200 }),
    contractYear(10_330_003, `${NUMBER}-19-0-0`, 2010, { award_amount: 300 }),
  ];
  const links = [1, 2, 3].map((n) =>
    publicationRow({ applid: 10_330_003, coreproject: NUMBER, pmid: 39_000_000 + n }),
  );

  it.each([
    { input: NUMBER, kind: 'grant', match: 'latest', shown: 10_330_003 },
    { input: 'NO1-HC-900159', kind: 'grant', match: 'latest', shown: 10_330_003 },
    { input: `${NUMBER}-001`, kind: 'grant', match: 'exact', shown: 10_330_002 },
    { input: 'HC900159', kind: 'short', match: 'latest', shown: 10_330_003 },
    { input: '10330001', kind: 'appl_id', match: 'exact', shown: 10_330_001 },
  ])('given as $input is found with its history and articles', async (expected) => {
    serve(nih, { projects: years, links });
    const answer = await getProject(expected.input);
    expect(answer).toMatchObject({
      found: true,
      query: { kind: expected.kind, resolved_as: NUMBER },
      record_match: expected.match,
      project: { appl_id: expected.shown },
      publications: { total_links: 3, pmids: [39_000_003, 39_000_002, 39_000_001] },
      related_projects: [],
      totals: { award_years: 3, total_award_amount: 600 },
    });
    expect(answer.funding_history.map(({ project_num }) => project_num)).toEqual([
      `${NUMBER}-19-0-0`,
      `${NUMBER}-001`,
      `${NUMBER}-000`,
    ]);
  });

  it('stands beside a grant that has its institute and serial number, and is no part of it', async () => {
    serve(nih, { projects: [...years, grantYear(10_330_010, 'R01HC900159', 2001)] });
    const answer = await getProject('R01HC900159');
    expect(answer.funding_history).toHaveLength(1);
    expect(answer.related_projects.map(({ core_project_num }) => core_project_num)).toEqual([
      NUMBER,
    ]);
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
    const { found, funding_history, guidance, history_total, project, text, totals } =
      await getProject('10210051');
    expect({ found, funding_history, history_total, totals }).toEqual({
      found: true,
      funding_history: [],
      history_total: 0,
      totals: null,
    });
    expect(project?.award_amount).toBe(300_000);
    expect(guidance).toMatch(/one subproject of a larger award.*no record of.*P30CA900211/);
    expect(text).toContain('0 of 0 shown.');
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
      history_total: 0,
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

  it('finds a long modification line without counting sibling lines or orders', async () => {
    const full = '75N91019D00024-P00003-759102500016-28';
    const exact = contractYear(10_300_081, full, 2025, { award_amount: 321 });
    const siblings = [
      contractYear(10_300_082, '75N91019D00024-P00003-759102500016-281', 2026),
      contractYear(10_300_083, '75N91019D00024-P00004-759102500016-28', 2026),
      contractYear(10_300_084, '75N91019D00024-P00003-759102500017-28', 2026),
    ];
    nih.projects((request) => {
      const { appl_ids, project_nums } = request.body.criteria;
      if (appl_ids) return pageOf([exact], request);
      if (!Array.isArray(project_nums) || typeof project_nums[0] !== 'string') {
        throw new Error('Expected a project number.');
      }
      const [value] = project_nums;
      // RePORTER misses the full number but returns the line under its shorter prefixes.
      const rows =
        value === full
          ? []
          : [exact, ...siblings].filter((row) => row.project_num?.includes(value));
      return pageOf(rows, request);
    });

    const answer = await getProject(full.toLowerCase(), { include_publications: false });
    expect(answer).toMatchObject({
      found: true,
      record_match: 'exact',
      query: { kind: 'other', resolved_as: full },
      project: { appl_id: 10_300_081, project_num: full },
      history_total: 1,
      totals: { award_years: 1, total_award_amount: 321 },
    });
    expect(answer.text).toContain(full);
    expect(answer.text).toContain('$321');
    expect(answer.text).not.toContain('759102500016-281');
    const absent = await getProject('75N91019D00024-P00003-759102500016-29');
    expect(absent).toMatchObject({ found: false, project: null, totals: null, history_total: 0 });
    expect(absent.guidance).toContain('prefix 75N91019D00024-P00003-759102500016-2');
    expect(absent.text).toContain('prefix 75N91019D00024-P00003-759102500016-2');
    expect(absent.guidance).not.toContain('RePORTER matches it to');
  });

  it.each([
    ['75N93020D00005-P00008-759302000001-5', '75N93020D00005-P00008-759302000001-5'],
    ['75N91019D00024-P00003-759102500016000001-28', '75N91019D00024-P00003-75910250001600'],
    ['HHSP233201500059I/ HHSP23337010T', 'HHSP233201500059I'],
    ['233-03-0034-10', '233-03-0034-10'],
  ])('uses a selective lookup for %s', async (project, opening) => {
    serve(nih, { projects: [contractYear(10_300_091, project, 2024)] });
    const answer = await getProject(project, { include_publications: false });
    expect(answer.record_match).toBe('exact');
    expect(askedOf(nih)[0]?.criteria).toEqual({
      project_nums: [opening],
      exclude_subprojects: true,
    });
  });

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

  it('is found by its appl_id with the history of its base contract family', async () => {
    serve(nih, { projects: orders });
    const answer = await getProject('10300001');
    expect(answer.query).toEqual({
      input: '10300001',
      kind: 'appl_id',
      resolved_as: 'HHSP233299900059I',
    });
    expect(answer.project?.appl_id).toBe(10_300_001);
    expect(answer.funding_history).toHaveLength(3);
    expect(answer.related_projects).toEqual([]);
    expect(answer.guidance).toContain('2 distinct task orders under HHSP233299900059I');
  });

  it('of a non-family contract is found by its appl_id with the history of its exact number', async () => {
    serve(nih, {
      projects: [
        contractYear(10_300_051, '233-03-0034-10', 2003, { award_amount: 40_000 }),
        contractYear(10_300_052, '233-03-0034-10', 2004, { award_amount: 60_000 }),
      ],
    });
    const answer = await getProject('10300051', { include_publications: false });
    expect(answer.query).toEqual({
      input: '10300051',
      kind: 'appl_id',
      resolved_as: '233-03-0034-10',
    });
    expect(answer.funding_history).toHaveLength(2);
    expect(answer.totals).toMatchObject({ award_years: 2, total_award_amount: 100_000 });
  });

  it('that opens more numbers than can be read is not said to be missing', async () => {
    const siblings = Array.from({ length: 2001 }, (_, index) =>
      contractYear(10_320_000 + index, `75N93099D${String(index).padStart(5, '0')}`, 2020),
    );
    serve(nih, { projects: siblings });
    const { found, guidance, history_total, truncated } = await getProject('75N93099D');
    expect(history_total).toBeNull();
    expect(truncated).toBe(true);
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

describe('a base contract number', () => {
  it('resolves HHSN citations in one history request, reunites prefixed and unprefixed rows, and notes the dropped prefix', async () => {
    const rows = [
      contractYear(10_340_001, 'HHSN263201200031I-01', 2013, { award_amount: 100_000 }),
      contractYear(10_340_002, '263201200031I-0-27100001-1', 2017, { award_amount: 250_000 }),
      contractYear(10_340_003, '272201400008C-0-0-1', 2014, { award_amount: 400_000 }),
      contractYear(10_340_004, '272201400008C-P00018-9999-1', 2021, { award_amount: 600_000 }),
    ];
    serve(nih, { projects: rows });

    const reunited = await getProject('HHSN263201200031I', { include_publications: false });
    expect(reunited).toMatchObject({
      found: true,
      query: { input: 'HHSN263201200031I', kind: 'contract', resolved_as: '263201200031I' },
      record_match: 'latest',
      project: { appl_id: 10_340_002 },
      history_total: 2,
      totals: { award_years: 2, projects: 1, total_award_amount: 350_000 },
      related_projects: [],
    });
    expect(reunited.guidance).toContain('HHSN');
    expect(reunited.guidance).not.toContain('task orders');
    expect(askedOf(nih).map(({ criteria }) => criteria)).toEqual([
      { project_nums: ['263201200031I'], exclude_subprojects: true },
      { appl_ids: [10_340_002] },
    ]);

    const hyphenated = await getProject('HHSN-272-2014-00008C/AI/NIAID NIH HHS/United States', {
      include_publications: false,
    });
    expect(hyphenated).toMatchObject({
      found: true,
      query: { kind: 'contract', resolved_as: '272201400008C' },
      history_total: 2,
      totals: { award_years: 2, projects: 1, total_award_amount: 1_000_000 },
    });
    expect(hyphenated.guidance).toContain('HHSN');
    expect(hyphenated.guidance).not.toContain('task orders');
    expect(hyphenated.text).toContain('272201400008C');
  });

  it('excludes off-family substring hits and suggests the full number in guidance', async () => {
    serve(nih, {
      projects: [contractYear(10_340_010, 'GS-10F-0050L/HHSP233201500115G', 2018)],
    });
    const answer = await getProject('HHSP233201500115G', { include_publications: false });
    expect(answer).toMatchObject({
      found: false,
      query: { input: 'HHSP233201500115G', kind: 'contract', resolved_as: 'HHSP233201500115G' },
      project: null,
      funding_history: [],
      totals: null,
    });
    expect(answer.guidance).toContain('1 award-year under longer or similar numbers');
    expect(answer.guidance).toContain('"GS-10F-0050L/HHSP233201500115G"');
    expect(answer.guidance).toContain('Send one of those whole.');
  });

  it('adds a task-order guidance line for multi-order vehicles and omits it for single-task contracts', async () => {
    serve(nih, {
      projects: [
        contractYear(10_340_021, '75N93020D00005-0-759302000001-1', 2020, { award_amount: 100 }),
        contractYear(10_340_022, '75N93020D00005-P00002-759302000001-2', 2021, {
          award_amount: 200,
        }),
        contractYear(10_340_023, '75N93020D00005-0-759302100001-1', 2022, { award_amount: 300 }),
        contractYear(10_340_024, '75N93019C00051-0-9999-1', 2019, { award_amount: 400 }),
        contractYear(10_340_025, '75N93019C00051-P00008-9999-2', 2020, { award_amount: 500 }),
        contractYear(10_340_026, 'HHSP233201500059I/ HHSP23337010T', 2018, { award_amount: 600 }),
        contractYear(10_340_027, 'HHSP233201500059I/HHSP23337001T', 2019, { award_amount: 700 }),
      ],
    });
    const idiq = await getProject('75N93020D00005', { include_publications: false });
    expect(idiq.totals).toMatchObject({ award_years: 3, projects: 1, total_award_amount: 600 });
    expect(idiq.guidance).toContain('2 distinct task orders under 75N93020D00005');
    expect(idiq.guidance).toContain('modification line');
    expect(idiq.text).toContain('modification line');
    expect(idiq.guidance).not.toContain('inspect one order alone');

    const hhsp = await getProject('HHSP233201500059I', { include_publications: false });
    expect(hhsp.totals).toMatchObject({ award_years: 2, projects: 1, total_award_amount: 1300 });
    expect(hhsp.guidance).toContain('2 distinct task orders under HHSP233201500059I');

    const single = await getProject('75N93019C00051', { include_publications: false });
    expect(single.totals).toMatchObject({ award_years: 2, projects: 1, total_award_amount: 900 });
    expect(single.guidance).toBeNull();
  });

  it('handles 5-digit N contracts with dual lookup, related 6-digit rows, publications, and pre-2007 fallback', async () => {
    const split = [
      contractYear(10_340_031, 'N01HC95160-16-0-0', 2007, {
        award_amount: 100,
        core_project_num: 'N01HC95160-',
        principal_investigators: [lead],
      }),
      contractYear(10_340_032, 'N01HC95160-27-0-1', 2015, {
        award_amount: 200,
        core_project_num: 'N01HC95160-',
        principal_investigators: [lead],
      }),
      contractYear(10_340_033, 'N01HC095160-000', 1999, {
        award_amount: 50,
        core_project_num: 'N01HC095160',
        principal_investigators: [lead],
      }),
    ];
    const preOnly = [
      contractYear(10_340_041, 'N01HC095199-000', 1998, {
        award_amount: 75,
        core_project_num: 'N01HC095199',
      }),
    ];
    const links = [
      publicationRow({ applid: 10_340_033, coreproject: 'N01HC095160', pmid: 39_100_001 }),
      publicationRow({ applid: 10_340_033, coreproject: 'N01HC095160', pmid: 39_100_002 }),
      publicationRow({ applid: 10_340_041, coreproject: 'N01HC095199', pmid: 39_100_009 }),
    ];
    serve(nih, { projects: [...split, ...preOnly], links });

    const both = await getProject('N01HC95160');
    expect(both).toMatchObject({
      found: true,
      query: { input: 'N01HC95160', kind: 'contract', resolved_as: 'N01HC95160' },
      history_total: 2,
      totals: { award_years: 2, projects: 1, total_award_amount: 300 },
      publications: { total_links: 2, pmids: [39_100_002, 39_100_001] },
    });
    expect(both.related_projects).toEqual([
      expect.objectContaining({
        core_project_num: 'N01HC095160',
        first_fiscal_year: 1999,
        last_fiscal_year: 1999,
        shares_investigator: true,
      }),
    ]);
    expect(askedOf(nih).map(({ criteria, from }) => [from, criteria])).toEqual([
      ['projects', { project_nums: ['N01HC95160', 'N01HC095160'], exclude_subprojects: true }],
      ['projects', { appl_ids: [10_340_032] }],
      ['publications', { core_project_nums: ['N01HC095160'] }],
    ]);

    const fallback = await getProject('N01-HC-95199');
    expect(fallback).toMatchObject({
      found: true,
      query: { input: 'N01-HC-95199', kind: 'contract', resolved_as: 'N01HC095199' },
      history_total: 1,
      totals: { award_years: 1, projects: 1, total_award_amount: 75 },
      publications: { total_links: 1, pmids: [39_100_009] },
      related_projects: [],
    });
    expect(fallback.guidance).toContain(
      'The serial number 95199 was filled to six digits, as 095199.',
    );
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
