/**
 * @fileoverview One person's portfolio: what counts, whose money it is, and the lists around it. The dollars
 * are added up by hand.
 * @module tests/mcp-server/tools/definitions/get-pi-portfolio-totals.test
 */

import { describe, expect, it } from 'vitest';
import { contractYear, grantYear, organization, person } from '../../../fixtures/lookup-rows.js';
import { publicationRow, type SourceProject } from '../../../fixtures/source-rows.js';
import { useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import { getPortfolio } from '../../../helpers/lookup-tools.js';
import { askedOf, serve } from '../../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

const wren = person('Wren', 'Tolliver', 601);
const wrenBeside = { ...wren, is_contact_pi: false };
const isolde = person('Isolde', 'Quarrowby', 602);
const isoldeBeside = { ...isolde, is_contact_pi: false };
const NHLBI = {
  abbreviation: 'NHLBI',
  code: 'HL',
  name: 'National Heart, Lung, and Blood Institute',
};

const ALPHA = organization('ALPHA COLLEGE', '1');
const BETA = organization('BETA INSTITUTE', '2');

/** Four projects, one of them a contract, and a subproject of a center that names someone else. */
const AWARDS: SourceProject[] = [
  grantYear(11_100_001, 'R01CA910001', 2020, {
    award_amount: 300_000,
    organization: ALPHA,
    principal_investigators: [wren, isoldeBeside],
  }),
  grantYear(11_100_002, 'R01CA910001', 2021, {
    award_amount: null,
    organization: ALPHA,
    principal_investigators: [wren, isoldeBeside],
  }),
  grantYear(11_100_003, 'R01CA910001', 2021, {
    award_amount: 5000,
    award_type: '3',
    organization: ALPHA,
    principal_investigators: [wren],
    project_num: '3R01CA910001-21S1',
    project_title: 'A supplement for a freezer',
  }),
  grantYear(11_100_004, 'U01HL910002', 2023, {
    agency_ic_admin: NHLBI,
    award_amount: 1_000_000,
    is_active: true,
    organization: BETA,
    principal_investigators: [
      isolde,
      wrenBeside,
      person('Ambrose', 'Tilliver', null, { isContact: false }),
    ],
  }),
  grantYear(11_100_005, 'R03CA910003', 2010, {
    award_amount: 50_000,
    organization: ALPHA,
    principal_investigators: [wren],
  }),
  contractYear(11_100_006, 'HHSN261201200001C', 2012, {
    award_amount: 10_000,
    organization: ALPHA,
    principal_investigators: [wren],
  }),
  grantYear(11_100_007, 'P30CA910004', 2022, {
    award_amount: 777_777,
    organization: ALPHA,
    principal_investigators: [wren],
    subproject_id: '5001',
  }),
  grantYear(11_100_008, 'P30CA910004', 2022, {
    award_amount: 9_000_000,
    principal_investigators: [person('Dorrit', 'Rectorly', 603)],
  }),
];

const LINKS = [
  publicationRow({ coreproject: 'R01CA910001', pmid: 35_000_001 }),
  publicationRow({ coreproject: 'R01CA910001', pmid: 35_000_002 }),
  // One article of two grants: two links, one PMID.
  publicationRow({ coreproject: 'U01HL910002', pmid: 35_000_002 }),
  publicationRow({ coreproject: 'P30CA910004', pmid: 35_000_009 }),
];

const readAll = (options: Omit<Parameters<typeof getPortfolio>[0], 'pi_profile_id'> = {}) => {
  serve(nih, { links: LINKS, projects: AWARDS });
  return getPortfolio({ pi_profile_id: 601, ...options });
};

describe('the totals', () => {
  it('cover every award that names the person, subprojects aside', async () => {
    const { subproject_award_years, totals } = await readAll();
    expect(totals).toEqual({
      award_years: 6,
      subprojects_counted: 0,
      projects: 4,
      // 300,000 + 5,000 + 1,000,000 + 50,000 + 10,000.
      total_award_amount: 1_365_000,
      award_years_without_amount: 1,
      median_award_amount: 50_000,
      award_amount_spread: { min: 5_000, p25: 10_000, p75: 300_000, max: 1_000_000 },
      multiyear_award_years: 0,
      multiyear_award_amount: null,
      multiyear_unknown_award_years: 0,
      active_award_years: 1,
      active_award_amount: 1_000_000,
      first_fiscal_year: 2010,
      last_fiscal_year: 2023,
      // Everything but the U01, whose contact is someone else.
      contact_pi_amount: 365_000,
      other_role_amount: 1_000_000,
    });
    expect(subproject_award_years).toBe(1);
  });

  it('of someone who is always the contact have no other amount, which is null and not zero', async () => {
    serve(nih, { projects: AWARDS.filter(({ appl_id }) => appl_id !== 11_100_004) });
    const { text, totals } = await getPortfolio({ pi_profile_id: 601 });
    expect(totals).toMatchObject({
      total_award_amount: 365_000,
      contact_pi_amount: 365_000,
      other_role_amount: null,
    });
    expect(text).toContain('not reported from the others');
  });

  it('of someone who is never the contact have no contact amount', async () => {
    serve(nih, { projects: AWARDS });
    const { investigator, projects, totals } = await getPortfolio({ pi_name: 'Quarrowby' });
    // The R01 of 2020 and 2021 beside Tolliver, and the U01 as contact.
    expect(totals).toMatchObject({
      award_years: 3,
      total_award_amount: 1_300_000,
      contact_pi_amount: 1_000_000,
      other_role_amount: 300_000,
    });
    expect(projects.map(({ project_key, role }) => [project_key, role])).toEqual([
      ['U01HL910002', 'contact'],
      ['R01CA910001', 'multi_pi'],
    ]);
    expect(investigator?.organizations_as_contact).toBe(true);
  });

  it('are null amounts when no award has one published', async () => {
    serve(nih, {
      projects: [
        grantYear(11_100_020, 'I01BX910005', 2022, {
          award_amount: null,
          principal_investigators: [wren],
        }),
      ],
    });
    const { by_fiscal_year, projects, text, totals } = await getPortfolio({ pi_profile_id: 601 });
    expect(totals).toMatchObject({
      award_years: 1,
      award_years_without_amount: 1,
      total_award_amount: null,
      median_award_amount: null,
      contact_pi_amount: null,
      other_role_amount: null,
    });
    expect(projects[0]?.total_award_amount).toBeNull();
    expect(by_fiscal_year[0]?.total_award_amount).toBeNull();
    expect(text).not.toContain('$0');
  });

  it('are broken down by institute and by year', async () => {
    const { by_administering_ic, by_fiscal_year } = await readAll();
    expect(
      by_administering_ic.map((group) => [
        group.key,
        group.award_years,
        group.projects,
        group.total_award_amount,
        group.award_years_without_amount,
      ]),
    ).toEqual([
      ['NHLBI', 1, 1, 1_000_000, 0],
      ['NCI', 5, 3, 365_000, 1],
    ]);
    expect(by_fiscal_year.map((group) => [group.key, group.total_award_amount])).toEqual([
      ['2010', 50_000],
      ['2012', 10_000],
      ['2020', 300_000],
      ['2021', 5000],
      ['2023', 1_000_000],
    ]);
  });

  it('set multi-year awards apart in every total and group, and say nothing more about them', async () => {
    const of = (applId: number, fiscalYear: number, amount: number, flag: string | null) =>
      grantYear(applId, 'R01CA910020', fiscalYear, {
        award_amount: amount,
        multiyear_award_flag: flag,
        principal_investigators: [wren],
      });
    serve(nih, {
      projects: [
        of(11_100_040, 2009, 200_000, null),
        of(11_100_041, 2024, 300_000, 'N'),
        of(11_100_042, 2025, 2_500_000, 'Y'),
      ],
    });
    const answer = await getPortfolio({ pi_profile_id: 601 });
    expect(answer.totals).toMatchObject({
      multiyear_award_years: 1,
      multiyear_award_amount: 2_500_000,
      multiyear_unknown_award_years: 1,
      total_award_amount: 3_000_000,
    });
    const figures = (groups: typeof answer.by_fiscal_year) =>
      groups.map((group) => [group.key, group.multiyear_award_years, group.multiyear_award_amount]);
    expect(figures(answer.by_fiscal_year)).toEqual([
      ['2009', null, null],
      ['2024', 0, null],
      ['2025', 1, 2_500_000],
    ]);
    expect(figures(answer.by_administering_ic)).toEqual([['NCI', 1, 2_500_000]]);
    expect(answer.text).toContain('**Multiyear award amount:** $2,500,000');
    expect(answer.guidance).toBeNull();
  });
});

describe('the projects', () => {
  it('are described by their latest base award, the most recent first', async () => {
    const { project_count, projects, truncated } = await readAll();
    expect(projects).toEqual([
      {
        project_key: 'U01HL910002',
        title: 'U01HL910002 in 2023',
        activity_code: 'U01',
        administering_ic: 'NHLBI',
        role: 'multi_pi',
        first_fiscal_year: 2023,
        last_fiscal_year: 2023,
        award_years: 1,
        total_award_amount: 1_000_000,
        is_active: true,
      },
      {
        project_key: 'R01CA910001',
        title: 'R01CA910001 in 2021',
        activity_code: 'R01',
        administering_ic: 'NCI',
        role: 'contact',
        first_fiscal_year: 2020,
        last_fiscal_year: 2021,
        award_years: 3,
        total_award_amount: 305_000,
        is_active: false,
      },
      {
        project_key: '261201200001C',
        title: 'Contract work in 2012',
        activity_code: 'N01',
        administering_ic: 'NCI',
        role: 'contact',
        first_fiscal_year: 2012,
        last_fiscal_year: 2012,
        award_years: 1,
        total_award_amount: 10_000,
        is_active: false,
      },
      {
        project_key: 'R03CA910003',
        title: 'R03CA910003 in 2010',
        activity_code: 'R03',
        administering_ic: 'NCI',
        role: 'contact',
        first_fiscal_year: 2010,
        last_fiscal_year: 2010,
        award_years: 1,
        total_award_amount: 50_000,
        is_active: false,
      },
    ]);
    expect({ project_count, truncated }).toEqual({ project_count: 4, truncated: false });
  });

  it('of one year are ordered by amount, with an unpublished one last', async () => {
    const of = (applId: number, core: string, award_amount: number | null) =>
      grantYear(applId, core, 2024, { award_amount, principal_investigators: [wren] });
    serve(nih, {
      projects: [
        of(11_100_031, 'R01CA910011', null),
        of(11_100_032, 'R01CA910012', 0),
        of(11_100_033, 'R01CA910013', 20_000),
        of(11_100_034, 'R01CA910014', 90_000),
      ],
    });
    const { projects } = await getPortfolio({ pi_profile_id: 601 });
    expect(projects.map(({ project_key }) => project_key)).toEqual([
      'R01CA910014',
      'R01CA910013',
      'R01CA910012',
      'R01CA910011',
    ]);
  });

  it('take their role from the latest award-year', async () => {
    serve(nih, {
      projects: [
        grantYear(11_100_041, 'R01CA910021', 2022, { principal_investigators: [wren] }),
        grantYear(11_100_042, 'R01CA910021', 2023, {
          principal_investigators: [isolde, wrenBeside],
        }),
      ],
    });
    const { projects, totals } = await getPortfolio({ pi_profile_id: 601 });
    expect(projects[0]?.role).toBe('multi_pi');
    // The amounts go by each year's own role.
    expect(totals).toMatchObject({ contact_pi_amount: 450_000, other_role_amount: 450_000 });
  });

  it('are cut at project_limit, and nothing else is', async () => {
    const whole = await readAll();
    const cut = await readAll({ project_limit: 1 });
    expect(cut.projects.map(({ project_key }) => project_key)).toEqual(['U01HL910002']);
    expect(cut.truncated).toBe(true);
    expect(cut.guidance).toBe(`${whole.guidance} Raise project_limit to list more projects.`);
    const {
      projects: _all,
      text: _wholeText,
      truncated: _whole,
      guidance: _before,
      ...figures
    } = whole;
    const {
      projects: _one,
      text: _cutText,
      truncated: _cut,
      guidance: _after,
      ...figuresOfCut
    } = cut;
    expect(figuresOfCut).toEqual(figures);
    expect(figuresOfCut.project_count).toBe(4);
  });

  it('label the projects active column as Budget period active while keeping Candidates and Totals labels', async () => {
    serve(nih, { links: LINKS, projects: AWARDS });
    const { text } = await getPortfolio({ pi_name: 'Quarrowby' });
    const projectsTableHeader = text.split('\n').find((line) => line.startsWith('| Project |'));
    const candidatesTableHeader = text
      .split('\n')
      .find((line) => line.startsWith('| Profile id | Name | Match |'));
    expect(projectsTableHeader).toContain('| Budget period active |');
    expect(projectsTableHeader).not.toContain('| Active |');
    expect(candidatesTableHeader).toContain('| Active award |');
    expect(text).toContain('**Active award-years:**');
    expect(text).toContain('**Active award amount:**');
  });
});

describe('the people around them', () => {
  it('are everyone else on the awards, by how many projects they share', async () => {
    const { co_investigators } = await readAll();
    // Quarrowby shares two projects over three award-years. The center's director shares none.
    expect(co_investigators).toEqual([
      { profile_id: 602, name: 'Isolde Quarrowby', projects: 2 },
      { profile_id: null, name: 'Ambrose Tilliver', projects: 1 },
    ]);
  });

  it('are told apart by name alone without a profile id, and never merged with one who has it', async () => {
    const nameless = (first: string, last: string) =>
      person(first, last, null, { isContact: false });
    serve(nih, {
      projects: [
        grantYear(11_100_051, 'R01CA910031', 1990, {
          principal_investigators: [wren, nameless('Isolde', 'Quarrowby'), nameless('Bram', 'Ott')],
        }),
        grantYear(11_100_052, 'R01CA910032', 1991, {
          principal_investigators: [wren, nameless('Isolde', 'Quarrowby'), isoldeBeside],
        }),
      ],
    });
    const { co_investigators } = await getPortfolio({ pi_profile_id: 601 });
    expect(co_investigators).toHaveLength(3);
    expect(co_investigators).toEqual(
      expect.arrayContaining([
        { profile_id: null, name: 'Isolde Quarrowby', projects: 2 },
        { profile_id: 602, name: 'Isolde Quarrowby', projects: 1 },
        { profile_id: null, name: 'Bram Ott', projects: 1 },
      ]),
    );
    expect(co_investigators[0]?.projects).toBe(2);
  });

  it('are all listed, however many', async () => {
    const crowd = Array.from({ length: 140 }, (_, index) =>
      person('Pax', `Number${index}`, 7000 + index, { isContact: false }),
    );
    serve(nih, {
      projects: [
        grantYear(11_100_061, 'U54CA910041', 2022, { principal_investigators: [wren, ...crowd] }),
      ],
    });
    const { co_investigators, truncated } = await getPortfolio({
      pi_profile_id: 601,
      project_limit: 1,
    });
    expect(co_investigators).toHaveLength(140);
    expect(truncated).toBe(false);
  });
});

describe('the organizations', () => {
  it('are those of the awards the person is the contact of, with their years', async () => {
    const { investigator } = await readAll();
    expect(investigator).toEqual({
      profile_id: 601,
      name: 'Wren Tolliver',
      organizations: [{ name: 'ALPHA COLLEGE', first_fiscal_year: 2010, last_fiscal_year: 2022 }],
      organizations_as_contact: true,
    });
  });

  it("are marked as other people's when the person is never the contact", async () => {
    serve(nih, {
      projects: [
        grantYear(11_100_071, 'R01CA910051', 2024, {
          organization: BETA,
          principal_investigators: [isolde, wrenBeside],
        }),
      ],
    });
    const { investigator, totals } = await getPortfolio({ pi_profile_id: 601 });
    expect(investigator).toMatchObject({
      organizations: [{ name: 'BETA INSTITUTE' }],
      organizations_as_contact: false,
    });
    expect(totals).toMatchObject({ contact_pi_amount: null, other_role_amount: 450_000 });
  });
});

describe('the linked articles', () => {
  it('are counted over the grants alone, once per link and once per article', async () => {
    const { publication_links } = await readAll();
    expect(publication_links).toEqual({ total_links: 3, distinct_pmids: 2, complete: true });
    // Neither the contract, whose core number is shared, nor the center of the subproject.
    const cores = nih.requests.at(-1)?.body.criteria.core_project_nums as string[];
    expect(cores.toSorted()).toEqual(['R01CA910001', 'R03CA910003', 'U01HL910002']);
  });

  /** One grant with `count` articles. */
  const withArticles = (count: number) => {
    serve(nih, {
      links: Array.from({ length: count }, (_, index) =>
        publicationRow({ coreproject: 'R01CA910061', pmid: 36_000_000 + index }),
      ),
      projects: [grantYear(11_100_081, 'R01CA910061', 2022, { principal_investigators: [wren] })],
    });
    return getPortfolio({ pi_profile_id: 601 });
  };

  it('are counted apart up to 1,000 links, on two pages', async () => {
    const { publication_links } = await withArticles(1000);
    expect(publication_links).toEqual({ total_links: 1000, distinct_pmids: 1000, complete: true });
    expect(askedOf(nih).filter(({ from }) => from === 'publications')).toHaveLength(2);
  });

  it('are only totalled above that', async () => {
    const { publication_links, text } = await withArticles(1001);
    expect(publication_links).toEqual({ total_links: 1001, distinct_pmids: null, complete: false });
    expect(askedOf(nih).filter(({ from }) => from === 'publications')).toHaveLength(1);
    expect(text).toMatch(/\*\*Distinct PMIDs:\*\* not/);
  });

  it('are null without a grant to look up', async () => {
    serve(nih, { projects: AWARDS.filter(({ appl_id }) => appl_id === 11_100_006) });
    const { publication_links, totals } = await getPortfolio({ pi_profile_id: 601 });
    expect(publication_links).toBeNull();
    expect(totals?.total_award_amount).toBe(10_000);
    expect(nih.requests).toHaveLength(1);
  });

  it('count linked articles for 5-digit N contracts using their 6-digit zero-filled core', async () => {
    serve(nih, {
      projects: [
        contractYear(11_100_099, 'N01HC95160-16-0-0', 2007, {
          award_amount: 100_000,
          core_project_num: 'N01HC95160-',
          principal_investigators: [wren],
        }),
        contractYear(11_100_100, 'N01HC95160-27-0-1', 2015, {
          award_amount: 200_000,
          core_project_num: 'N01HC95160-',
          principal_investigators: [wren],
        }),
      ],
      links: [
        publicationRow({ coreproject: 'N01HC095160', pmid: 35_000_011 }),
        publicationRow({ coreproject: 'N01HC095160', pmid: 35_000_012 }),
      ],
    });
    const { projects, publication_links, totals } = await getPortfolio({ pi_profile_id: 601 });
    expect(totals).toMatchObject({ award_years: 2, projects: 1, total_award_amount: 300_000 });
    expect(projects.map(({ project_key }) => project_key)).toEqual(['N01HC95160']);
    expect(publication_links).toEqual({ total_links: 2, distinct_pmids: 2, complete: true });
    expect(nih.requests.at(-1)?.body.criteria.core_project_nums).toEqual(['N01HC095160']);
  });
});

describe('subprojects', () => {
  const howToList =
    'nihreporter_search_projects with pi_profile_ids [601] and include_subprojects true';

  it('are counted apart, with a way to list them', async () => {
    const { guidance } = await readAll();
    expect(guidance).toMatch(/1 award-year\b/);
    expect(guidance).toContain(howToList);
  });

  it('alone resolve to a person with nothing to total', async () => {
    serve(nih, { links: LINKS, projects: AWARDS.filter(({ appl_id }) => appl_id >= 11_100_007) });
    const answer = await getPortfolio({ pi_profile_id: 601 });
    expect(answer).toMatchObject({
      status: 'resolved',
      investigator: { profile_id: 601, name: 'Wren Tolliver' },
      totals: null,
      projects: [],
      project_count: 0,
      by_administering_ic: [],
      by_fiscal_year: [],
      co_investigators: [],
      subproject_award_years: 1,
      publication_links: null,
      truncated: false,
    });
    expect(answer.guidance).toMatch(/only on subprojects/);
    expect(answer.guidance).toContain(howToList);
  });

  it('count for nothing even when the parent award names the person too', async () => {
    const parent = grantYear(11_100_091, 'P30CA910071', 2022, {
      award_amount: 2_000_000,
      principal_investigators: [wren],
    });
    const core = grantYear(11_100_092, 'P30CA910071', 2022, {
      award_amount: 400_000,
      principal_investigators: [wren],
      subproject_id: '5001',
    });
    serve(nih, { projects: [parent, core] });
    const { subproject_award_years, totals } = await getPortfolio({ pi_profile_id: 601 });
    expect(totals).toMatchObject({ award_years: 1, total_award_amount: 2_000_000 });
    expect(subproject_award_years).toBe(1);
  });
});

describe('more than 2,500 award-years', () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      grantYear(12_000_000 + index, `R01CA${920_000 + (index % 900)}`, 2020, {
        award_amount: 10,
        organization: ALPHA,
        principal_investigators: [wren],
      }),
    );

  it('are never totalled in part', async () => {
    serve(nih, { links: LINKS, projects: many(2501) });
    const answer = await getPortfolio({ pi_profile_id: 601 });
    expect(answer).toMatchObject({
      status: 'resolved',
      investigator: { profile_id: 601, organizations: [{ name: 'ALPHA COLLEGE' }] },
      totals: null,
      projects: [],
      project_count: null,
      by_administering_ic: [],
      by_fiscal_year: [],
      co_investigators: [],
      subproject_award_years: null,
      publication_links: null,
    });
    expect(answer.guidance).toContain('2,501 award-years');
    expect(answer.guidance).toContain('nihreporter_search_projects with pi_profile_ids [601]');
    expect(answer.guidance).toContain(
      'For totals, call nihreporter_analyze_funding with pi_profile_ids [601].',
    );
    expect(nih.requests).toHaveLength(5);
  });

  it('at 2,500 are totalled whole', async () => {
    serve(nih, { projects: many(2500) });
    const answer = await getPortfolio({ pi_profile_id: 601, project_limit: 3 });
    expect(answer.totals).toMatchObject({ award_years: 2500, total_award_amount: 25_000 });
    expect(answer.project_count).toBe(900);
    expect(answer.projects).toHaveLength(3);
    const capped = await getPortfolio({ pi_profile_id: 601, project_limit: 500 });
    expect(capped.projects).toHaveLength(500);
    expect(capped.guidance).toContain('nihreporter_search_projects with pi_profile_ids [601]');
    expect(capped.guidance).not.toContain('Raise project_limit');
  });
});

describe('requests', () => {
  it('for an id read the awards newest first, subprojects included, and then the links', async () => {
    await readAll();
    expect(
      askedOf(nih).map(({ criteria, from }) => [from, Object.keys(criteria).toSorted()]),
    ).toEqual([
      ['projects', ['exclude_subprojects', 'pi_profile_ids']],
      ['publications', ['core_project_nums']],
    ]);
    expect(nih.requests[0]?.body).toMatchObject({
      criteria: { exclude_subprojects: false, pi_profile_ids: [601] },
      limit: 500,
      sort_field: 'appl_id',
      sort_order: 'desc',
    });
    expect(nih.requests[0]?.body.include_fields).not.toContain('Terms');
  });

  it('serve counts above their caps at the caps, and report both', async () => {
    const { clamped } = await readAll({ candidate_limit: 101, project_limit: 501 });
    expect(clamped).toEqual([
      { input: 'candidate_limit', requested: 101, applied: 100 },
      { input: 'project_limit', requested: 501, applied: 500 },
    ]);
  });
});
