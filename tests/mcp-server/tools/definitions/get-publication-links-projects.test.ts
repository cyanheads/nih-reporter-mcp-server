/**
 * @fileoverview The links tool asked about grants: the articles of each one, page by page, and the projects it
 * can't list any for.
 * @module tests/mcp-server/tools/definitions/get-publication-links-projects.test
 */

import { describe, expect, it } from 'vitest';
import { contractYear, grantYear } from '../../../fixtures/lookup-rows.js';
import { publicationRow } from '../../../fixtures/source-rows.js';
import { useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import { failureOf, getLinks, TOOLS } from '../../../helpers/lookup-tools.js';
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
});

describe('input', () => {
  it('that cannot be read is named in full, before any request', async () => {
    const { data, message } = await failureOf(TOOLS.links, {
      projects: ['R01CA900400', 'R01CA90040', 'nonsense'],
    });
    expect(data.reason).toBe('invalid_identifier');
    expect(message).toContain('"R01CA90040"');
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
