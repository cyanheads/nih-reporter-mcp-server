/**
 * @fileoverview The links tool asked about grants: the articles of each one, page by page, the projects it
 * can't list any for, and how a long list is read over several calls.
 * @module tests/mcp-server/tools/definitions/get-publication-links-projects.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { contractYear, grantYear } from '../../../fixtures/lookup-rows.js';
import { publicationRow } from '../../../fixtures/source-rows.js';
import { settle, useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import {
  failureOf,
  followDeferred,
  getLinks,
  MODES,
  missingFrom,
  TOOLS,
} from '../../../helpers/lookup-tools.js';
import { askedOf, serve } from '../../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

const linksOf = (core: string, count: number, from = 30_000_001) =>
  Array.from({ length: count }, (_, index) =>
    publicationRow({ applid: 10_600_001, coreproject: core, pmid: from + index }),
  );

/** Requests as the grants they asked about, in order. */
const coresAsked = () => askedOf(nih).map(({ criteria }) => criteria.core_project_nums);

describe('one project', () => {
  it('gets its articles newest first, and a total of its own', async () => {
    serve(nih, {
      links: [...linksOf('R01CA900400', 3), ...linksOf('R01CA900401', 5, 31_000_001)],
    });
    const answer = await getLinks({ projects: ['5R01CA900400-07'] });
    expect(answer.projects).toEqual([
      {
        input: '5R01CA900400-07',
        core_project_num: 'R01CA900400',
        total_links: 3,
        reachable_links: 3,
        pmids: [30_000_003, 30_000_002, 30_000_001],
        next_offset: null,
        guidance: null,
      },
    ]);
    expect(answer).toMatchObject({
      articles: [],
      unlinked_pmids: [],
      deferred: [],
      truncated: false,
      clamped: [],
    });
    expect(answer.notice).toBeUndefined();
    expect(nih.requests.map(({ body }) => body)).toEqual([
      {
        criteria: { core_project_nums: ['R01CA900400'] },
        limit: 100,
        offset: 0,
        sort_field: 'pmid',
        sort_order: 'desc',
      },
    ]);
  });

  it('is walked to its end by next_offset, whatever the limit of each call', async () => {
    serve(nih, { links: linksOf('R01CA900400', 7) });
    const pages = [
      await getLinks({ projects: ['R01CA900400'], limit: 3 }),
      await getLinks({ projects: ['R01CA900400'], limit: 2, offset: 3 }),
      await getLinks({ projects: ['R01CA900400'], limit: 50, offset: 5 }),
    ];
    expect(pages.flatMap(({ projects }) => projects[0]?.pmids)).toEqual([
      30_000_007, 30_000_006, 30_000_005, 30_000_004, 30_000_003, 30_000_002, 30_000_001,
    ]);
    expect(pages.map(({ projects }) => projects[0]?.next_offset)).toEqual([3, 5, null]);
    expect(pages.map(({ truncated }) => truncated)).toEqual([true, true, false]);
  });

  it('with a limit of one reads the total alone', async () => {
    serve(nih, { links: linksOf('R01CA900400', 424) });
    const { projects } = await getLinks({ projects: ['R01CA900400'], limit: 1 });
    expect(projects[0]).toMatchObject({ total_links: 424, pmids: [30_000_424], next_offset: 1 });
  });

  it.each([424, 900])('says that an offset of %i is past the end', async (offset) => {
    serve(nih, { links: linksOf('R01CA900400', 424) });
    const { projects, truncated } = await getLinks({ projects: ['R01CA900400'], offset });
    expect(projects[0]).toMatchObject({
      total_links: 424,
      reachable_links: 424,
      pmids: [],
      next_offset: null,
    });
    expect(projects[0]?.guidance).toMatch(new RegExp(`${offset} is past the last of 424`));
    expect(truncated).toBe(false);
  });

  it('without links says what that can and cannot mean', async () => {
    serve(nih, {});
    const { projects, truncated } = await getLinks({ projects: ['R01CA900499'] });
    expect(projects).toEqual([
      {
        input: 'R01CA900499',
        core_project_num: 'R01CA900499',
        total_links: 0,
        reachable_links: 0,
        pmids: [],
        next_offset: null,
        guidance:
          "No PMIDs are linked to R01CA900499. A number RePORTER doesn't hold looks the same; check it with nihreporter_get_project.",
      },
    ]);
    expect(truncated).toBe(false);
  });
});

describe('the window of 10,000 links', () => {
  it('ends at its last row', async () => {
    serve(nih, { links: linksOf('P30CA900410', 10_050) });
    const { projects, truncated } = await getLinks({ projects: ['P30CA900410'], offset: 9_999 });
    // The 10,000th newest of PMIDs 30,000,001 to 30,010,050.
    expect(projects[0]).toMatchObject({
      total_links: 10_050,
      reachable_links: 10_000,
      pmids: [30_000_051],
      next_offset: null,
    });
    expect(projects[0]?.guidance).toMatch(/10,000 of 10,050/);
    expect(truncated).toBe(false);
    expect(nih.requests[0]?.body.limit).toBe(1);
  });

  it('refuses an offset at or past it without a request', async () => {
    const failure = await failureOf(TOOLS.links, { projects: ['P30CA900410'], offset: 10_000 });
    expect(failure.data.reason).toBe('offset_beyond_window');
    expect(failure.message).toContain('10000');
    expect(nih.requests).toHaveLength(0);
  });
});

describe('several projects', () => {
  it('are read one at a time, each with its own total and page', async () => {
    serve(nih, {
      links: [...linksOf('R01CA900400', 4), ...linksOf('R01CA900401', 2, 31_000_001)],
    });
    const { projects, truncated } = await getLinks({
      projects: ['R01CA900401', 'R01CA900400', 'R01CA900402'],
      limit: 3,
      offset: 1,
    });
    expect(projects.map((item) => [item.core_project_num, item.total_links, item.pmids])).toEqual([
      ['R01CA900401', 2, [31_000_001]],
      ['R01CA900400', 4, [30_000_003, 30_000_002, 30_000_001]],
      ['R01CA900402', 0, []],
    ]);
    expect(truncated).toBe(false);
    expect(coresAsked()).toEqual([['R01CA900401'], ['R01CA900400'], ['R01CA900402']]);
    expect(nih.requests.map(({ atMs }) => atMs)).toEqual([0, 1100, 2200]);
  });

  it('are truncated when any one of them has more', async () => {
    serve(nih, {
      links: [...linksOf('R01CA900400', 4), ...linksOf('R01CA900401', 2, 31_000_001)],
    });
    const { projects, truncated } = await getLinks({
      projects: ['R01CA900401', 'R01CA900400'],
      limit: 3,
    });
    expect(projects.map(({ next_offset }) => next_offset)).toEqual([null, 3]);
    expect(truncated).toBe(true);
  });

  it('written twice are read once, and a notice names the second spelling', async () => {
    serve(nih, {
      projects: [grantYear(10_600_001, 'R01CA900400', 2022)],
      links: linksOf('R01CA900400', 2),
    });
    const { notice, projects } = await getLinks({
      projects: ['R01CA900400', '5 r01 ca900400-3', '10600001', 'R01CA900400'],
    });
    expect(projects.map(({ input }) => input)).toEqual(['R01CA900400']);
    expect(notice).toContain('"5 r01 ca900400-3" is the same project as "R01CA900400"');
    expect(notice).toContain('"10600001" is the same project as "R01CA900400"');
    // The same text twice needs no explaining.
    expect(notice?.match(/is the same project as/g)).toHaveLength(2);
    expect(coresAsked().slice(1)).toEqual([['R01CA900400']]);
  });

  it('beyond ten are deferred as they were given, and work when sent back', async () => {
    const cores = Array.from(
      { length: 13 },
      (_, index) => `R01CA9005${String(index).padStart(2, '0')}`,
    );
    serve(nih, {
      links: cores.map((core, index) => publicationRow({ coreproject: core, pmid: 1000 + index })),
    });
    const [first = '', ...others] = cores;
    const first10 = await getLinks({
      // A repeat takes no place among the ten.
      projects: [first, `1${first}-01`, ...others.slice(0, 10), '5R01CA900511-02', cores[12] ?? ''],
    });
    expect(first10.projects.map((item) => item.core_project_num)).toEqual(cores.slice(0, 10));
    expect(first10.deferred).toEqual(['R01CA900510', '5R01CA900511-02', 'R01CA900512']);
    expect(first10.truncated).toBe(true);
    expect(nih.requests).toHaveLength(10);

    const rest = await getLinks({ projects: first10.deferred });
    expect(rest.projects.map(({ pmids }) => pmids)).toEqual([[1010], [1011], [1012]]);
    expect({ deferred: rest.deferred, truncated: rest.truncated }).toEqual({
      deferred: [],
      truncated: false,
    });
  });

  it('that cannot be looked up take a place among the ten all the same', async () => {
    const cores = Array.from({ length: 9 }, (_, index) => `R01CA90060${index}`);
    serve(nih, {});
    const { deferred, projects } = await getLinks({
      projects: ['75N93099D00001', '19999999', ...cores],
    });
    expect(projects).toHaveLength(10);
    expect(deferred).toEqual(['R01CA900608']);
  });
});

describe('a list of projects', () => {
  /** `count` grants with consecutive serial numbers, from R01CA910001 on. */
  const coresFrom = (first: number, count: number) =>
    Array.from({ length: count }, (_, index) => `R01CA${910_000 + first + index}`);

  /** Seven articles for each grant, with PMIDs that tell the grants apart. */
  const sevenEach = (cores: string[]) =>
    cores.flatMap((core) => linksOf(core, 7, Number(core.slice(5)) * 10));

  /** One award-year of each grant, whose application id ends like its serial number. */
  const yearsOf = (cores: string[]) =>
    cores.map((core) => grantYear(10_000_000 + Number(core.slice(5)), core, 2022));

  const walk = (projects: string[], page: { limit?: number; offset?: number } = {}) =>
    followDeferred(projects, 60, (left) => getLinks({ projects: left, ...page }));

  it('of ten is read whole, and nothing is said about it', async () => {
    const cores = coresFrom(1, 10);
    serve(nih, { links: sevenEach(cores) });
    const { deferred, notice, projects, truncated } = await getLinks({ projects: cores });
    expect(projects.map((item) => item.core_project_num)).toEqual(cores);
    expect({ deferred, notice, truncated }).toEqual({
      deferred: [],
      notice: undefined,
      truncated: false,
    });
  });

  it('of eleven defers the last one, on both surfaces', async () => {
    const cores = coresFrom(1, 11);
    serve(nih, { links: sevenEach(cores) });
    const { deferred, notice, projects, text, truncated } = await getLinks({ projects: cores });
    expect(projects).toHaveLength(10);
    expect(deferred).toEqual(['R01CA910011']);
    expect(truncated).toBe(true);
    expect(notice).toBe(
      'This call covers the first 10 of 11 distinct projects and leaves 1 in deferred. Send deferred back as projects until it comes back empty.',
    );
    expect(text).toContain('- **Projects read:** 10\n');
    expect(text).toContain('- **Deferred:** R01CA910011\n');
  });

  it('of sixty is covered once by six calls', async () => {
    const cores = coresFrom(1, 60);
    serve(nih, { links: sevenEach(cores) });
    const answers = await walk(cores);
    expect(answers.map(({ deferred }) => deferred)).toEqual(
      [10, 20, 30, 40, 50, 60].map((read) => cores.slice(read)),
    );
    expect(answers[0]?.notice).toMatch(/first 10 of 60 distinct projects and leaves 50/);
    expect(answers.at(-1)?.notice).toBeUndefined();
    expect(answers.map(({ truncated }) => truncated)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(answers.flatMap(({ projects }) => projects.map(({ input }) => input))).toEqual(cores);
    // Nothing deferred is asked about before its turn.
    expect(coresAsked()).toEqual(cores.map((core) => [core]));
  });

  it('in every form at once, with repeats, is covered once', async () => {
    const cores = coresFrom(1, 24);
    serve(nih, { links: sevenEach(cores), projects: yearsOf(cores) });
    const spell = [
      (core: string) => core,
      (core: string) => `10${core.slice(5)}`,
      (core: string) => `5${core}-02`,
      (core: string) => core.toLowerCase().replace('ca', ' ca-'),
    ];
    const typed = cores.map((core, index) => spell[index % 4]?.(core) ?? '');
    const respelled = cores.map((core, index) => spell[(index + 1) % 4]?.(core) ?? '');
    const answers = await walk([...typed, '75N93099D00001', '19999999', ...respelled, ...typed]);
    const read = answers.flatMap(({ projects }) => projects);
    expect(answers.map(({ projects }) => projects.length)).toEqual([10, 10, 6]);
    expect(read.map(({ input }) => input)).toEqual([...typed, '75N93099D00001', '19999999']);
    expect(read.map((item) => item.core_project_num)).toEqual([...cores, null, null]);
    expect(read.slice(0, 24).every(({ total_links }) => total_links === 7)).toBe(true);
  });

  it('is read at the same page throughout, which the notice says to keep', async () => {
    const cores = coresFrom(1, 12);
    serve(nih, { links: sevenEach(cores) });
    const [first, last] = await walk(cores, { limit: 2, offset: 3 });
    expect(first?.notice).toBe(
      'This call covers the first 10 of 12 distinct projects and leaves 2 in deferred. Send deferred back as projects with limit 2 and offset 3 until it comes back empty.',
    );
    // The fourth and fifth newest of seven.
    expect(first?.projects[0]?.pmids).toEqual([9_100_013, 9_100_012]);
    expect(last?.projects.map(({ pmids }) => pmids)).toEqual([
      [9_100_113, 9_100_112],
      [9_100_123, 9_100_122],
    ]);
    // Every project has a page left, so the last call is truncated without anything deferred.
    expect(last).toMatchObject({ deferred: [], truncated: true });
    expect(last?.notice).toBeUndefined();
  });

  it.each([
    { page: { offset: 3 }, keep: ' with offset 3' },
    { page: { limit: 2 }, keep: ' with limit 2' },
    { page: { limit: 9000 }, keep: ' with limit 500' },
    { page: { limit: 100, offset: 0 }, keep: '' },
  ])('sent with $page is to be continued as projects$keep', async ({ keep, page }) => {
    serve(nih, {});
    const { notice } = await getLinks({ projects: coresFrom(1, 11), ...page });
    expect(notice).toContain(`Send deferred back as projects${keep} until it comes back empty.`);
  });

  it('names a grant once when an application id and its number stand on two sides of the cut', async () => {
    const cores = coresFrom(1, 13);
    serve(nih, { links: sevenEach(cores), projects: yearsOf(cores) });
    const { deferred, notice, projects } = await getLinks({
      projects: [
        '10910001',
        ...cores.slice(1, 10),
        // Read already, under its application id and under its number.
        'R01CA910001',
        '10910010',
        // Neither is read, and each is one project under two names.
        '10910011',
        'R01CA910011',
        '5R01CA910012-02',
        '10910012',
        'R01CA910013',
      ],
    });
    expect(projects.map((item) => [item.input, item.core_project_num])).toEqual([
      ['10910001', 'R01CA910001'],
      ...cores.slice(1, 10).map((core) => [core, core]),
    ]);
    expect(deferred).toEqual(['10910011', '5R01CA910012-02', 'R01CA910013']);
    expect(notice).toBe(
      'This call covers the first 10 of 13 distinct projects and leaves 3 in deferred. Send deferred back as projects until it comes back empty. Listed once, as first written: "R01CA910001" is the same project as "10910001", "10910010" is the same project as "R01CA910010", "R01CA910011" is the same project as "10910011", "10910012" is the same project as "5R01CA910012-02".',
    );
    // One request traces every application id, those of deferred projects too.
    expect(askedOf(nih)[0]).toEqual({
      from: 'projects',
      criteria: { appl_ids: [10_910_001, 10_910_010, 10_910_011, 10_910_012] },
      offset: 0,
      limit: 4,
    });
    expect(nih.requests).toHaveLength(11);
  });

  it('explains a second spelling once, however often it is repeated', async () => {
    serve(nih, {});
    const { notice, projects } = await getLinks({
      projects: ['R01CA910001', ...Array.from({ length: 200 }, () => '5R01CA910001-02')],
    });
    expect(projects).toHaveLength(1);
    expect(notice).toBe(
      'Listed once, as first written: "5R01CA910001-02" is the same project as "R01CA910001".',
    );
  });

  it.each(['nonsense', 'R01CA9100010'])(
    'that ends in %s fails before any request, though it would not be read yet',
    async (unreadable) => {
      const { data, message } = await failureOf(TOOLS.links, {
        projects: [...coresFrom(1, 498), unreadable, unreadable],
      });
      expect(data.reason).toBe('invalid_identifier');
      expect(message).toBe(`Can't be read as a project number or an appl_id: "${unreadable}".`);
      expect(nih.requests).toHaveLength(0);
    },
  );

  describe.each(MODES)('at its longest, $mode', ({ tools }) => {
    it('has every application id traced, and what is deferred is cut on neither surface', async () => {
      const cores = coresFrom(1, 500);
      serve(nih, { links: sevenEach(cores), projects: yearsOf(cores) });
      const applIds = cores.map((core) => `10${core.slice(5)}`);
      const result = await settle(
        // A blank is no entry.
        runToolContract(tools.links, { projects: ['', ...applIds] } as never),
      );
      expect(missingFrom(result)).toEqual([]);
      const { deferred, projects } = tools.links.output.parse(result.structuredContent);
      expect(projects.map((item) => item.core_project_num)).toEqual(cores.slice(0, 10));
      expect(deferred).toEqual(applIds.slice(10));
      expect(askedOf(nih)[0]?.limit).toBe(500);
      expect(nih.requests).toHaveLength(11);
    });

    it('is refused with one more, repeats included', async () => {
      const { code, message } = await failureOf(tools.links, {
        projects: [...coresFrom(1, 500), 'R01CA910001'],
      });
      expect(code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(message).toMatch(/projects.*<=500 items/);
      expect(nih.requests).toHaveLength(0);
    });
  });
});

describe('a grant number as papers write it', () => {
  const FILLED = (typed: string) =>
    `The serial number ${typed} was filled to six digits, as 0${typed}. If it had lost a digit, the grant meant is another one.`;
  const NONE = {
    core_project_num: null,
    total_links: null,
    reachable_links: null,
    pmids: [],
    next_offset: null,
  };

  it('is looked up with every other short one, and each gets its own answer', async () => {
    serve(nih, {
      projects: [
        grantYear(10_620_001, 'R01CA900420', 2020),
        grantYear(10_620_002, 'P30CA090421', 2021),
        grantYear(10_620_003, 'K99CA900422', 2018),
        grantYear(10_620_004, 'R00CA900422', 2021),
      ],
      links: [...linksOf('R01CA900420', 2), ...linksOf('P30CA090421', 1, 31_000_001)],
    });
    const answer = await getLinks({
      projects: ['CA900420', 'NIH CA-90421', 'K99/R00CA900422', 'CA900423', 'CA90424'],
    });
    const shared =
      '2 grants have the number CA900422: K99CA900422 and R00CA900422. RePORTER files article links by grant, so send the one you mean, or all of them.';
    const missing = (number: string) =>
      `RePORTER holds no grant under ${number}. Check the number, or find the project with nihreporter_search_projects.`;
    expect(answer.projects).toEqual([
      {
        input: 'CA900420',
        core_project_num: 'R01CA900420',
        total_links: 2,
        reachable_links: 2,
        pmids: [30_000_002, 30_000_001],
        next_offset: null,
        guidance: null,
      },
      {
        input: 'NIH CA-90421',
        core_project_num: 'P30CA090421',
        total_links: 1,
        reachable_links: 1,
        pmids: [31_000_001],
        next_offset: null,
        guidance: FILLED('90421'),
      },
      { input: 'K99/R00CA900422', ...NONE, guidance: shared },
      { input: 'CA900423', ...NONE, guidance: missing('CA900423') },
      { input: 'CA90424', ...NONE, guidance: `${FILLED('90424')} ${missing('CA090424')}` },
    ]);
    expect(answer.notice).toBeUndefined();
    expect(askedOf(nih).map(({ criteria }) => criteria)).toEqual([
      {
        project_nums: ['CA900420', 'CA090421', 'CA900422', 'CA900423', 'CA090424'],
        exclude_subprojects: true,
      },
      { core_project_nums: ['R01CA900420'] },
      { core_project_nums: ['P30CA090421'] },
    ]);
  });

  it.each([
    { input: 'NIH RO1 CA900420', guidance: 'The activity code RO1 was read as R01.' },
    { input: 'R01 CA900420/CA/NCI NIH HHS/United States', guidance: null },
  ])('with its activity code needs no lookup: "$input"', async ({ guidance, input }) => {
    serve(nih, { links: linksOf('R01CA900420', 1) });
    const { projects } = await getLinks({ projects: [input] });
    expect(projects).toMatchObject([{ core_project_num: 'R01CA900420', guidance, total_links: 1 }]);
    expect(nih.requests).toHaveLength(1);
  });

  it.each([
    { projects: ['CA900420', 'R01CA900420', 'CA900420-03'], first: 'CA900420' },
    { projects: ['5R01CA900420-02', 'CA900420'], first: '5R01CA900420-02' },
  ])('and in full is one grant, read and listed once: $projects', async ({ first, projects }) => {
    serve(nih, {
      projects: [grantYear(10_620_001, 'R01CA900420', 2020)],
      links: linksOf('R01CA900420', 2),
    });
    const answer = await getLinks({ projects });
    expect(answer.projects.map(({ core_project_num, input }) => [input, core_project_num])).toEqual(
      [[first, 'R01CA900420']],
    );
    expect(coresAsked().filter(Boolean)).toEqual([['R01CA900420']]);
    const others = projects.slice(1).map((other) => `"${other}" is the same project as "${first}"`);
    for (const other of others) expect(answer.notice).toContain(other);
    expect(answer.notice).toMatch(/^Listed once, as first written: /);
  });

  it('is looked up only when this call reads it, and is deferred as it was typed', async () => {
    const full = Array.from({ length: 9 }, (_, index) => `R01CA90043${index}`);
    serve(nih, { projects: [grantYear(10_620_001, 'R01CA900430', 2020)] });
    const answer = await getLinks({
      projects: [...full, 'CA900430', 'NIH CA-900440', 'CA900441', 'ca 900440'],
    });
    expect(answer.deferred).toEqual(['NIH CA-900440', 'CA900441']);
    expect(askedOf(nih)[0]?.criteria).toEqual({
      project_nums: ['CA900430'],
      exclude_subprojects: true,
    });
    // Nine are left of the ten, since the last of them is the first.
    expect(answer.projects.map(({ input }) => input)).toEqual(full);
    expect(coresAsked().filter(Boolean)).toHaveLength(9);
    expect(answer.notice).toContain('This call covers the first 10 of 12 distinct projects');
    expect(answer.notice).toContain('"CA900430" is the same project as "R01CA900430"');
  });

  it('is not said to have no grant when the lookup fails', async () => {
    nih.projects(() => ({ status: 500 }));
    const { data } = await failureOf(TOOLS.links, { projects: ['CA900420'] });
    expect(data.reason).toBe('upstream_unavailable');
  });
});

describe('an application id', () => {
  it('is traced to its grant, and one request traces them all', async () => {
    serve(nih, {
      projects: [
        grantYear(10_600_001, 'R01CA900400', 2022),
        grantYear(10_600_002, 'R01CA900401', 2020),
        grantYear(10_600_003, 'P30CA900410', 2020, { subproject_id: '5001' }),
      ],
      links: [
        ...linksOf('R01CA900400', 1),
        ...linksOf('R01CA900401', 1, 31_000_001),
        ...linksOf('P30CA900410', 1, 32_000_001),
      ],
    });
    const { projects } = await getLinks({
      projects: ['10600001', 'https://reporter.nih.gov/project-details/10600002', '10600003'],
    });
    expect(projects.map((item) => [item.core_project_num, item.pmids])).toEqual([
      ['R01CA900400', [30_000_001]],
      ['R01CA900401', [31_000_001]],
      ['P30CA900410', [32_000_001]],
    ]);
    expect(askedOf(nih)[0]).toEqual({
      from: 'projects',
      criteria: { appl_ids: [10_600_001, 10_600_002, 10_600_003] },
      offset: 0,
      limit: 3,
    });
    expect(nih.requests).toHaveLength(4);
  });

  it('with no record is answered with nulls and not with zeros', async () => {
    serve(nih, {});
    const { projects, text } = await getLinks({ projects: ['19999999'] });
    expect(projects).toEqual([
      {
        input: '19999999',
        core_project_num: null,
        total_links: null,
        reachable_links: null,
        pmids: [],
        next_offset: null,
        guidance: expect.stringMatching(/no record.*19999999/),
      },
    ]);
    expect(text).not.toMatch(/Linked articles:\*\* 0/);
    expect(nih.requests).toHaveLength(1);
  });
});

describe('a contract', () => {
  it('is answered without a request', async () => {
    const { projects, truncated } = await getLinks({ projects: ['75N93099D00005-P00005-1'] });
    expect(projects).toEqual([
      {
        input: '75N93099D00005-P00005-1',
        core_project_num: null,
        total_links: null,
        reachable_links: null,
        pmids: [],
        next_offset: null,
        guidance: expect.stringMatching(/only a grant has/),
      },
    ]);
    expect(truncated).toBe(false);
    expect(nih.requests).toHaveLength(0);
  });

  it('given once by number and once by appl_id is one project', async () => {
    serve(nih, {
      projects: [contractYear(10_600_020, 'HHSP233299900059I/ HHSP23337010T', 2018)],
    });
    const { notice, projects } = await getLinks({
      projects: ['hhsp233299900059i/hhsp23337010t', '10600020'],
    });
    expect(projects).toHaveLength(1);
    expect(projects[0]?.core_project_num).toBeNull();
    expect(notice).toContain('"10600020" is the same project as');
  });

  it('resolves a 5-digit N contract base to its 6-digit zero-filled core and skips non-N base contracts with guidance', async () => {
    serve(nih, { links: linksOf('N01HC095160', 3) });
    const { notice, projects } = await getLinks({
      projects: ['N01HC95160', 'N01HC095160', 'HHSN272201400008C'],
    });
    expect(projects).toEqual([
      {
        input: 'N01HC95160',
        core_project_num: 'N01HC095160',
        total_links: 3,
        reachable_links: 3,
        pmids: [30_000_003, 30_000_002, 30_000_001],
        next_offset: null,
        guidance: null,
      },
      {
        input: 'HHSN272201400008C',
        core_project_num: null,
        total_links: null,
        reachable_links: null,
        pmids: [],
        next_offset: null,
        guidance:
          'RePORTER files article links by core project number, which only a grant has to itself, so none are listed for 272201400008C.',
      },
    ]);
    expect(notice).toContain('"N01HC095160" is the same project as "N01HC95160"');
    expect(coresAsked()).toEqual([['N01HC095160']]);
  });
});

describe('input', () => {
  it('that cannot be read is named in full, before any request', async () => {
    const { data, message } = await failureOf(TOOLS.links, {
      projects: ['R01CA900400', 'R01CA9004000', 'nonsense'],
    });
    expect(data.reason).toBe('invalid_identifier');
    expect(message).toContain('"R01CA9004000"');
    expect(message).toContain('"nonsense"');
    expect(message).not.toContain('"R01CA900400"');
    expect(nih.requests).toHaveLength(0);
  });

  it.each([
    { name: 'both lists', input: { projects: ['R01CA900400'], pmids: ['1'] } },
    { name: 'neither', input: {} },
    { name: 'blanks for both', input: { projects: [' '], pmids: [''] } },
    { name: 'a page and nothing to page through', input: { limit: 5, offset: 5 } },
  ])('of $name asks for exactly one', async ({ input }) => {
    const { data } = await failureOf(TOOLS.links, input);
    expect(data.reason).toBe('one_direction_required');
    expect(nih.requests).toHaveLength(0);
  });

  it('with a blank beside a list uses the list', async () => {
    serve(nih, { links: linksOf('R01CA900400', 1) });
    const { projects } = await getLinks({ projects: 'R01CA900400' as never, pmids: [''] });
    expect(projects).toHaveLength(1);
  });

  it('above the cap is served at the cap', async () => {
    serve(nih, { links: linksOf('R01CA900400', 501) });
    const { clamped, projects } = await getLinks({ projects: ['R01CA900400'], limit: 5000 });
    expect(clamped).toEqual([{ input: 'limit', requested: 5000, applied: 500 }]);
    expect(projects[0]?.pmids).toHaveLength(500);
    expect(projects[0]?.next_offset).toBe(500);
  });
});
