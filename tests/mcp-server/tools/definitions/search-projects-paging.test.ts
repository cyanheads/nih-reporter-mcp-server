/**
 * @fileoverview The page a search returns: where it starts and ends, how much of the set can be reached, and
 * every notice about what the page can't say by itself.
 * @module tests/mcp-server/tools/definitions/search-projects-paging.test
 */

import { describe, expect, it } from 'vitest';
import { grantYear, organization } from '../../../fixtures/lookup-rows.js';
import { projectRow, projectRows } from '../../../fixtures/source-rows.js';
import { useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import { failureOf, search, TOOLS } from '../../../helpers/lookup-tools.js';

useFakeClock();
const nih = useFakeNih();

const YEAR = { fiscal_years: [2024] };

/** A page of `count` rows from a set of `total`, which would take long to build whole. */
const outOf = (total: number, count = 1) =>
  nih.projects(() => ({ body: { meta: { total }, results: projectRows(count) } }));

describe('paging', () => {
  it('walks a whole set by next_offset, each row once', async () => {
    nih.projects(projectRows(23));
    const seen: number[] = [];
    const steps: (number | null)[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = await search({ ...YEAR, offset, sort: 'appl_id' });
      seen.push(...page.projects.map(({ appl_id }) => appl_id));
      steps.push(page.next_offset);
      offset = page.next_offset;
    }
    expect(steps).toEqual([10, 20, null]);
    expect(seen).toEqual(Array.from({ length: 23 }, (_, index) => 10_000_023 - index));
  });

  it('describes the page it returns', async () => {
    nih.projects(projectRows(23));
    const page = await search({ ...YEAR, limit: 5, offset: 10 });
    expect(page).toMatchObject({
      total: 23,
      reachable_total: 23,
      offset: 10,
      limit: 5,
      next_offset: 15,
      search_url: 'https://reporter.nih.gov/search/Fake-Search_Id/projects',
    });
    expect(page.projects).toHaveLength(5);
    expect(page.notice).toBeUndefined();
    expect(page.text).toContain('(<https://reporter.nih.gov/search/Fake-Search_Id/projects>)');
  });

  it('ends on a page that is exactly full', async () => {
    nih.projects(projectRows(10));
    expect(await search(YEAR)).toMatchObject({ total: 10, next_offset: null });
  });

  it.each([23, 24, 900])(
    'past the end from %i is an empty page with the real total',
    async (offset) => {
      nih.projects(projectRows(23));
      const page = await search({ ...YEAR, offset });
      expect(page).toMatchObject({ projects: [], total: 23, next_offset: null, offset });
      expect(page.notice).toBe(`Offset ${offset} is past the last of 23 rows.`);
    },
  );

  it('serves a limit above the cap at the cap', async () => {
    nih.projects(projectRows(501));
    const { clamped, limit, next_offset, projects } = await search({ ...YEAR, limit: 1000 });
    expect(clamped).toEqual([{ input: 'limit', requested: 1000, applied: 500 }]);
    expect({ limit, next_offset, rows: projects.length }).toEqual({
      limit: 500,
      next_offset: 500,
      rows: 500,
    });
  });
});

describe('the window of 15,000 rows', () => {
  it('is what can be reached of a larger set, and a notice says so', async () => {
    outOf(16_234);
    const page = await search({ ...YEAR, limit: 1 });
    expect(page).toMatchObject({ total: 16_234, reachable_total: 15_000, next_offset: 1 });
    expect(page.notice).toBe(
      'Only the first 15,000 of 16,234 rows can be reached. Narrow by fiscal_years, agencies, or activity_codes; for totals use nihreporter_analyze_funding.',
    );
  });

  it('holds a set of exactly its size', async () => {
    outOf(15_000);
    const page = await search({ ...YEAR, limit: 1 });
    expect(page.reachable_total).toBe(15_000);
    expect(page.notice).toBeUndefined();
  });

  it('cuts the last page at its edge and offers no next one', async () => {
    outOf(16_234, 10);
    const { next_offset } = await search({ ...YEAR, limit: 100, offset: 14_990 });
    expect(nih.requests[0]?.body).toMatchObject({ limit: 10, offset: 14_990 });
    expect(next_offset).toBeNull();
  });

  it.each([15_000, 20_000])('refuses an offset of %i without a request', async (offset) => {
    const { data, message } = await failureOf(TOOLS.search, { ...YEAR, offset });
    expect(data.reason).toBe('offset_beyond_window');
    expect(message).toContain(String(offset));
    expect(nih.requests).toHaveLength(0);
  });
});

describe('a search with no hits', () => {
  const TEXT =
    'No award-years matched. Try text_operator "or", fewer words, or drop the narrowest filter. nihreporter_list_reference topic text_search has the syntax.';
  const NAME =
    'No award-years matched that name. Try the last name alone, or nihreporter_get_pi_portfolio to list candidates.';
  const ORGANIZATION =
    'No award-years matched. RePORTER may file the organization under another name: search one distinctive word of it, such as the city or state, and read organization on the rows.';
  const OTHERWISE = 'No award-years matched. Drop the narrowest filter and search again.';

  it.each([
    { input: { text: 'x', pi_name: 'Nobody', org_names: ['NOWHERE'] }, advice: TEXT },
    { input: { pi_name: 'Nobody', org_names: ['NOWHERE'] }, advice: NAME },
    { input: { org_names: ['NOWHERE'], ...YEAR }, advice: ORGANIZATION },
    { input: YEAR, advice: OTHERWISE },
    { input: { pi_profile_ids: [1] }, advice: OTHERWISE },
  ])('gives the advice that fits $input', async ({ advice, input }) => {
    nih.projects([]);
    const { next_offset, notice, projects, text, total } = await search(input);
    expect({ next_offset, projects, total }).toEqual({ next_offset: null, projects: [], total: 0 });
    // One piece of advice and never two.
    const given = [TEXT, NAME, ORGANIZATION, OTHERWISE].filter((other) => notice?.includes(other));
    expect(given).toEqual([advice]);
    expect(text).toContain(advice);
  });
});

describe('values that matched nothing', () => {
  const rows = [
    projectRow(),
    projectRow({ appl_id: 10_000_002, organization: organization('WESTERMOOR INSTITUTE', '2') }),
  ];

  it('are named when the page holds the whole set', async () => {
    nih.projects(rows);
    const { notice, unmatched_values } = await search({
      org_names: ['LAKEHOLLOW', 'OREGANO COAST', 'westermoor inst'],
      project_nums: ['R01CA900001', '5R01CA999999-02'],
    });
    expect(unmatched_values).toEqual([
      { filter: 'org_names', value: 'OREGANO COAST' },
      { filter: 'project_nums', value: 'R01CA999999' },
    ]);
    expect(notice).toBe(
      'Nothing in this set matches "OREGANO COAST", "R01CA999999". Check the spelling, or search one distinctive word alone.',
    );
  });

  it.each([
    { name: 'the set goes on past the page', page: { limit: 1 } },
    { name: 'the page starts past the first row', page: { offset: 1 } },
  ])('are not claimed when $name', async ({ page }) => {
    nih.projects(rows);
    const { notice, text, unmatched_values } = await search({
      org_names: ['OREGANO COAST'],
      ...page,
    });
    expect(unmatched_values).toBeNull();
    expect(text).toContain('**Values found on no award in the set:** not checked');
    expect(notice ?? '').not.toContain('Nothing in this set matches');
  });
});

describe('notices', () => {
  const CATEGORIES =
    "NIH puts spending categories on a center's subprojects, which are left out here. Set include_subprojects to see them.";
  const SUBPROJECTS =
    "Subproject amounts are already inside their parent's amount. Don't add these rows up.";
  const TIES =
    'Paging on in this sort can repeat some rows and miss others. Use sort "appl_id" to walk a full set.';
  const year = (from: string) =>
    `This set holds no award from ${from}. NIH assigns spending categories to its own awards only, from FY2008, after the year has closed, so an empty year can be missing data and not zero funding.`;

  it('say that spending categories sit on subprojects', async () => {
    nih.projects([projectRow()]);
    expect((await search({ spending_categories: ['132'] })).notice).toBe(CATEGORIES);
  });

  it('say not to add up subprojects, and drop the first once they are included', async () => {
    nih.projects([projectRow(), projectRow({ appl_id: 10_000_002, subproject_id: '5001' })]);
    const { notice } = await search({ spending_categories: ['132'], include_subprojects: true });
    expect(notice).toBe(SUBPROJECTS);
  });

  it('say nothing about adding up when there are no rows', async () => {
    nih.projects([]);
    const { notice } = await search({ ...YEAR, include_subprojects: true });
    expect(notice).not.toContain(SUBPROJECTS);
  });

  it('name a requested year that has no categorized award', async () => {
    nih.projects([projectRow()]);
    const { notice } = await search({
      fiscal_years: [2024, 2026],
      include_subprojects: true,
      spending_categories: ['132'],
    });
    expect(notice).toBe(`${year('FY2026')} ${SUBPROJECTS}`);
  });

  it('do not call a year empty from a page that is cut', async () => {
    nih.projects(projectRows(2));
    const { notice } = await search({
      fiscal_years: [2024, 2026],
      include_subprojects: true,
      limit: 1,
      spending_categories: ['132'],
    });
    expect(notice).toBe(SUBPROJECTS);
  });

  it('do not explain an empty year without spending categories', async () => {
    nih.projects([projectRow()]);
    expect((await search({ fiscal_years: [2024, 2026] })).notice).toBeUndefined();
  });

  it.each(['relevance', 'award_amount', 'fiscal_year', 'project_start', 'award_notice'] as const)(
    'warn wherever a sort by %s has another page before or after it',
    async (sort) => {
      nih.projects(projectRows(3));
      const first = await search({ text: 'rows', sort, limit: 1 });
      const last = await search({ text: 'rows', sort, limit: 1, offset: 2 });
      const whole = await search({ text: 'rows', sort });
      expect(first.notice).toBe(TIES);
      expect(last.notice).toBe(TIES);
      expect(whole.notice).toBeUndefined();
    },
  );

  it('are silent past the first page in appl_id order', async () => {
    nih.projects(projectRows(3));
    expect((await search({ ...YEAR, limit: 1, offset: 1 })).notice).toBeUndefined();
  });

  it('come together when several apply', async () => {
    outOf(16_234, 1);
    const { notice } = await search({
      limit: 1,
      offset: 1,
      sort: 'fiscal_year',
      spending_categories: ['132'],
    });
    for (const part of [CATEGORIES, 'Only the first 15,000 of 16,234 rows', TIES]) {
      expect(notice).toContain(part);
    }
  });
});

describe('subprojects', () => {
  it('are asked for only on request, and carry their id', async () => {
    const rows = [
      grantYear(10_000_051, 'P30CA900300', 2024),
      grantYear(10_000_052, 'P30CA900300', 2024, { subproject_id: '5001' }),
    ];
    nih.projects(rows);
    await search(YEAR);
    const { projects } = await search({ ...YEAR, include_subprojects: true });
    expect(nih.requests.map(({ body }) => body.criteria.exclude_subprojects)).toEqual([
      true,
      false,
    ]);
    expect(projects.map(({ subproject_id }) => subproject_id)).toEqual(['5001', null]);
  });
});
