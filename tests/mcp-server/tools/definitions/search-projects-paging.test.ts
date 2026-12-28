/**
 * @fileoverview The page a search returns: where it starts and ends, how much of the set can be reached, and
 * every notice about what the page can't say by itself.
 * @module tests/mcp-server/tools/definitions/search-projects-paging.test
 */

import { describe, expect, it } from 'vitest';
import { grantYear, organization, person } from '../../../fixtures/lookup-rows.js';
import { projectRow, projectRows } from '../../../fixtures/source-rows.js';
import { useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import {
  failureOf,
  getLinks,
  getPortfolio,
  getProject,
  search,
  TOOLS,
} from '../../../helpers/lookup-tools.js';
import { serve } from '../../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

const YEAR = { fiscal_years: [2024] };

describe('interpreting pasted filters', () => {
  it('keeps the literal trailing hyphen in a spaced opportunity pattern', async () => {
    nih.projects([]);
    const answer = await search({ opportunity_numbers: ['PA-20-185 -'] });
    expect(nih.requests[0]?.body.criteria.opportunity_numbers).toEqual(['PA-20-185-']);
    expect(answer.code_resolution[0]?.sent_as).toBe('PA-20-185-');
    expect(answer.text).toContain('PA-20-185-');
  });

  it('keeps every number and reports omitted words on a partial page', async () => {
    nih.projects(projectRows(2));
    const entry = 'RFA-CA-21-001 and PAR 21-035 (Parent R01)';
    const answer = await search({ opportunity_numbers: [entry], limit: 1 });
    expect(nih.requests[0]?.body.criteria.opportunity_numbers).toEqual([
      'RFA-CA-21-001',
      'PAR-21-035',
    ]);
    expect(answer.code_resolution.map((item) => item.sent_as)).toEqual([
      'RFA-CA-21-001',
      'PAR-21-035',
    ]);
    expect(answer.code_resolution[0]?.note).toContain('Parent R01');
    expect(answer.text).toContain('Parent R01');
    expect(answer.unmatched_values).toBeNull();
  });

  it.each([
    '(Parent R01)',
    'PA-20-185 (PAR-21-035)',
    'PA-20-185 (21-035)',
    'PAR-21-035 and *',
    'PAR-21-035 2024-01-01',
    'PAR-21-035/??',
    'PAR-21-035 and COVID-19',
  ])('refuses ambiguous %j before any lookup', async (entry) => {
    nih.projects([]);
    const error = await failureOf(TOOLS.search, {
      opportunity_numbers: [entry],
      org_countries: ['Atlantis'],
    });
    expect(error.data.reason).toBe('invalid_filter');
    expect(error.data.recovery?.hint).toContain('separate');
    expect(error.text).toContain('separate');
    expect(nih.requests).toHaveLength(0);
  });

  it('reports both ignored joining words without changing the request', async () => {
    nih.projects([]);
    const answer = await search({ text: 'cancer not breast or tumor' });
    expect(nih.requests[0]?.body.criteria.advanced_text_search).toMatchObject({
      search_text: 'cancer breast tumor',
    });
    expect(answer.notice).toContain('NOT with text_operator "advanced"');
    expect(answer.text).toContain('OR with text_operator "advanced"');
  });

  it('rejects a country consisting only of accents without consulting NIH', async () => {
    nih.projects([]);
    const error = await failureOf(TOOLS.search, { org_countries: ['\u0301'] });
    expect(error.data.reason).toBe('unknown_code');
    expect(error.text).toContain('countries');
    expect(nih.requests).toHaveLength(0);
  });

  it('normalizes em dashes in award and organization lookups', async () => {
    const project = '1R01CA900001—01';
    serve(nih, {
      projects: [grantYear(10_200_001, 'R01CA900001', 2024, { project_num: '1R01CA900001-01' })],
    });
    expect((await getProject(project)).project?.appl_id).toBe(10_200_001);
    expect((await getLinks({ projects: [project] })).text).toContain('R01CA900001');
    await search({ project_nums: [project], org_names: ['Carolina—Chapel'] });
    expect(nih.requests.at(-1)?.body.criteria).toMatchObject({
      project_nums: ['R01CA900001'],
      org_names: ['Carolina-Chapel'],
    });
    await getPortfolio({ pi_name: 'Marrowby', org_name: 'Carolina—Chapel' });
    expect(nih.requests.at(-1)?.body.criteria.org_names).toEqual(['Carolina-Chapel']);
  });
});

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
      'Nothing in this set matches "OREGANO COAST", "R01CA999999". Any other filter may have left its awards out. Otherwise check the spelling, and for an organization search one distinctive word of its name alone.',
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

describe('profile ids that no award names', () => {
  const rows = [
    projectRow({
      principal_investigators: [
        person('Wren', 'Tolliver', 701),
        person('Isolde', 'Quarrowby', 702, { isContact: false }),
        person('Ambrose', 'Tilliver', null, { isContact: false }),
      ],
    }),
    projectRow({ appl_id: 10_000_002, principal_investigators: null }),
  ];
  const NOT_NAMED = (where: string) =>
    `No award in this set names profile id 799. RePORTER may name the person only ${where}, or may not hold the id.`;

  it.each([
    { include_subprojects: false, says: NOT_NAMED('on subprojects or outside any other filter') },
    { include_subprojects: true, says: NOT_NAMED('outside any other filter') },
  ])(
    'are named beside the rows of the others, with include_subprojects $include_subprojects',
    async ({ include_subprojects, says }) => {
      nih.projects(rows);
      const { notice, text, unmatched_values } = await search({
        include_subprojects,
        pi_profile_ids: [702, 799],
      });
      expect(unmatched_values).toEqual([{ filter: 'pi_profile_ids', value: '799' }]);
      expect(notice?.startsWith(says)).toBe(true);
      expect(text).toContain('pi_profile_ids: "799"');
      expect(nih.requests).toHaveLength(1);
    },
  );

  it('are nobody when each is on some row', async () => {
    nih.projects(rows);
    const { notice, unmatched_values } = await search({ pi_profile_ids: [702, 701] });
    expect({ notice, unmatched_values }).toEqual({ notice: undefined, unmatched_values: [] });
  });

  it('are not claimed from a page that is not the whole set', async () => {
    nih.projects(rows);
    const { notice, unmatched_values } = await search({ limit: 1, pi_profile_ids: [799] });
    expect({ notice, unmatched_values }).toEqual({ notice: undefined, unmatched_values: null });
  });
});

describe('an organization name that finds several organizations', () => {
  const HOW_TO_CHOOSE =
    'To keep only some of them, send their full names in org_names with org_match "exact".';
  const at = (...names: string[]) =>
    names.map((name, index) =>
      projectRow({ appl_id: 10_000_001 + index, organization: organization(name, String(index)) }),
    );
  const searchFor = (org_names: string[], page: object = {}) =>
    search({ org_names, sort_order: 'asc', ...page });

  it('is said to, with the rows of each when the page holds the whole set', async () => {
    nih.projects(
      at('UNIVERSITY OF WESTERMOOR', 'WESTERMOOR UNIVERSITY', 'UNIVERSITY OF WESTERMOOR'),
    );
    const { notice, text } = await searchFor(['Westermoor University']);
    expect(notice).toBe(
      `"Westermoor University" matches 2 organizations: UNIVERSITY OF WESTERMOOR (2 award-years) and WESTERMOOR UNIVERSITY (1). One of them has exactly that name. ${HOW_TO_CHOOSE}`,
    );
    expect(text).toContain(notice);
    expect(nih.requests).toHaveLength(1);
  });

  it('is said of the page alone, without counts, when there are other pages', async () => {
    const rows = at(
      ...['WESTERMOOR UNIVERSITY', 'UNIVERSITY OF WESTERMOOR', 'WESTERMOOR UNIVERSITY'],
      ...['WESTERMOOR STATE UNIVERSITY', 'WESTERMOOR STATE UNIVERSITY'],
    );
    nih.projects(rows);
    const first = await searchFor(['Westermoor University'], { limit: 3 });
    expect(first.notice).toBe(
      `On this page alone, "Westermoor University" matches 2 organizations: WESTERMOOR UNIVERSITY and UNIVERSITY OF WESTERMOOR. One of them has exactly that name. ${HOW_TO_CHOOSE}`,
    );
    const last = await searchFor(['Westermoor University'], { limit: 3, offset: 1 });
    expect(last.notice).toContain('matches 3 organizations: ');
    // One name on a page says nothing about the rest of the set.
    const end = await searchFor(['Westermoor University'], { offset: 3 });
    expect(end.projects).toHaveLength(2);
    expect(end.notice).toBeUndefined();
  });

  it('says where the names are that a long list leaves out', async () => {
    const names = Array.from({ length: 12 }, (_, index) => `GULLHAVEN CENTER ${index + 10}`);
    nih.projects(at(...names));
    const whole = await searchFor(['GULLHAVEN'], { limit: 12 });
    expect(whole.notice).toBe(
      `"GULLHAVEN" matches 12 organizations: GULLHAVEN CENTER 10 (1 award-year), GULLHAVEN CENTER 11 (1), GULLHAVEN CENTER 12 (1), GULLHAVEN CENTER 13 (1), GULLHAVEN CENTER 14 (1), GULLHAVEN CENTER 15 (1), GULLHAVEN CENTER 16 (1), GULLHAVEN CENTER 17 (1), GULLHAVEN CENTER 18 (1), GULLHAVEN CENTER 19 (1), and 2 more. organization on the rows names them all. ${HOW_TO_CHOOSE}`,
    );
    const page = await searchFor(['GULLHAVEN'], { limit: 11 });
    expect(page.notice).toMatch(/GULLHAVEN CENTER 19, and 1 more\. organization on the rows/);
  });

  it('is not remarked on when whole names were asked for', async () => {
    nih.projects(at('WESTERMOOR UNIVERSITY', 'UNIVERSITY OF WESTERMOOR'));
    const { notice } = await searchFor(['WESTERMOOR UNIVERSITY'], { org_match: 'exact' });
    expect(notice ?? '').not.toContain('organizations');
  });

  it('comes right after the values that matched nothing', async () => {
    nih.projects(at('WESTERMOOR UNIVERSITY', 'UNIVERSITY OF WESTERMOOR'));
    const { notice } = await searchFor(['WESTERMOOR', 'GULLHAVEN'], {
      spending_categories: ['132'],
      text: "Westermoor's",
    });
    const starts = [
      'Nothing in this set matches "GULLHAVEN".',
      '"WESTERMOOR" matches 2 organizations: ',
      "RePORTER takes a word with 's ",
      'NIH puts spending categories ',
    ].map((start) => notice?.indexOf(start));
    expect(starts).not.toContain(-1);
    expect(starts).toEqual(starts.toSorted((a = 0, b = 0) => a - b));
  });
});

describe('an opportunity number that matches several or only as a partial/wildcard', () => {
  const under = (...numbers: string[]) =>
    numbers.map((opportunity_number, index) =>
      projectRow({ appl_id: 10_000_001 + index, opportunity_number }),
    );

  it('emits a bounded notice with counts when a prefix matches several numbers on the whole set', async () => {
    nih.projects(under('PA-20-185', 'PA-20-185', 'PA-20-186'));
    const { notice, text, unmatched_values } = await search({ opportunity_numbers: ['PA-20-18'] });
    expect(unmatched_values).toEqual([]);
    expect(notice).toContain(
      '"PA-20-18" matches 2 opportunity numbers: PA-20-185 (2 award-years) and PA-20-186 (1).',
    );
    expect(notice).toMatch(/substring/i);
    expect(text).toContain('PA-20-185');
    expect(text).toContain('PA-20-186');
  });

  it('caps listed opportunity numbers at 10 with remainder and pointer to rows', async () => {
    const numbers = Array.from(
      { length: 12 },
      (_, i) => `RFA-LM-21-${String(i + 1).padStart(3, '0')}`,
    );
    nih.projects(under(...numbers));
    const whole = await search({ opportunity_numbers: ['RFA-*-21-0*'], limit: 12 });
    expect(whole.notice).toContain('"RFA-*-21-0*" matches 12 opportunity numbers:');
    expect(whole.notice).toContain('and 2 more.');
    expect(whole.notice).toContain('opportunity_number on the rows names them all.');

    const paged = await search({ opportunity_numbers: ['RFA-*-21-0*'], limit: 11 });
    expect(paged.notice).toMatch(
      /^On this page alone, "RFA-\*-21-0\*" matches 11 opportunity numbers:/,
    );
    expect(paged.notice).toContain('and 1 more.');
  });

  it('emits a notice when a substring or wildcard matches a single opportunity number', async () => {
    nih.projects(under('PAR-21-035', 'PAR-21-035'));
    const sub = await search({ opportunity_numbers: ['AR-21-035'] });
    expect(sub.unmatched_values).toEqual([]);
    expect(sub.notice).toContain('"AR-21-035" matches PAR-21-035 (2 award-years).');
    expect(sub.text).toContain('PAR-21-035');

    const wild = await search({ opportunity_numbers: ['PAR-21-*'] });
    expect(wild.unmatched_values).toEqual([]);
    expect(wild.notice).toContain('"PAR-21-*" matches PAR-21-035 (2 award-years).');
  });

  it.each(['PAR-21-035', 'par-21-035'])(
    'emits no notice for an exact single match: %j',
    async (value) => {
      nih.projects(under('PAR-21-035'));
      const answer = await search({ opportunity_numbers: [value] });
      expect(answer.unmatched_values).toEqual([]);
      expect(answer.notice).toBeUndefined();
    },
  );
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

  it('put the plain form of a name after the values that matched nothing', async () => {
    nih.projects([projectRow()]);
    const { notice } = await search({
      include_subprojects: true,
      org_names: ['OREGANO COAST'],
      text: "Parkinson's",
      text_operator: 'or',
    });
    expect(notice).toBe(
      `Nothing in this set matches "OREGANO COAST". Any other filter may have left its awards out. Otherwise check the spelling, and for an organization search one distinctive word of its name alone. RePORTER takes a word with 's and the same word without it for two different ones, and text has only the first. To cover both forms of Parkinson's, add Parkinson to text. ${SUBPROJECTS}`,
    );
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

describe('fields_not_requested and row rendering', () => {
  it('lists all three optional fields once above the rows and omits them from each row by default', async () => {
    nih.projects(projectRows(2));
    const page = await search(YEAR);
    expect(page.fields_not_requested).toEqual([
      'abstract',
      'spending_categories',
      'program_officers',
    ]);
    expect(page.text).toContain(
      '**Fields not requested:** abstract, spending_categories, program_officers',
    );
    expect(page.text).toContain('**Budget period active:**');
    expect(page.text).not.toContain('**Active:**');
    expect(page.text).not.toContain('not requested or not reported');
    expect(page.text).not.toContain('**Spending categories:**');
    expect(page.text).not.toContain('**Program officers:**');
    expect(page.text).not.toContain('**Abstract:**');
  });

  it('lists only unrequested fields and renders null requested ones as not reported', async () => {
    nih.projects([
      projectRow({ appl_id: 10_000_001, abstract_text: 'A short abstract.' }),
      projectRow({ appl_id: 10_000_002, abstract_text: null }),
    ]);
    const page = await search({ ...YEAR, include: ['abstract'] });
    expect(page.fields_not_requested).toEqual(['spending_categories', 'program_officers']);
    expect(page.text).toContain('**Fields not requested:** spending_categories, program_officers');
    expect(page.text).toContain('> A short abstract.');
    expect(page.text).toContain('**Abstract:** not reported');
    expect(page.text).not.toContain('**Spending categories:**');
    expect(page.text).not.toContain('**Program officers:**');
    expect(page.text).not.toContain('not requested or not reported');
  });

  it('returns an empty list and prints none when all three optional fields are requested', async () => {
    nih.projects([
      projectRow({
        abstract_text: null,
        program_officers: null,
        spending_categories: null,
      }),
    ]);
    const page = await search({
      ...YEAR,
      include: ['abstract', 'spending_categories', 'program_officers'],
    });
    expect(page.fields_not_requested).toEqual([]);
    expect(page.text).toContain('**Fields not requested:** none');
    expect(page.text).toContain('**Spending categories:** not reported');
    expect(page.text).toContain('**Program officers:** not reported');
    expect(page.text).toContain('**Abstract:** not reported');
    expect(page.text).not.toContain('not requested or not reported');
  });

  it.each([
    { name: 'empty result', rows: [], offset: 0 },
    { name: 'offset past end', rows: projectRows(2), offset: 10 },
  ])('still populates and prints fields_not_requested on $name', async ({ offset, rows }) => {
    nih.projects(rows);
    const page = await search({ ...YEAR, offset });
    expect(page.projects).toEqual([]);
    expect(page.fields_not_requested).toEqual([
      'abstract',
      'spending_categories',
      'program_officers',
    ]);
    expect(page.text).toContain(
      '**Fields not requested:** abstract, spending_categories, program_officers',
    );
    expect(page.text).toContain('No award-years on this page.');
  });
});
