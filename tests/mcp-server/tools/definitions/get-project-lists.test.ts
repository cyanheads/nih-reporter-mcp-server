/**
 * @fileoverview The lists around an award: a long history, subprojects, and linked articles, each whole, cut,
 * empty, or not asked for, and the requests they take in the order they are sent.
 * @module tests/mcp-server/tools/definitions/get-project-lists.test
 */

import { describe, expect, it } from 'vitest';
import { contractYear, grantYear } from '../../../fixtures/lookup-rows.js';
import { publicationRow, type SourceProject } from '../../../fixtures/source-rows.js';
import { useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import { getLinks, getProject } from '../../../helpers/lookup-tools.js';
import { askedOf, serve } from '../../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

const CENTER = 'P30CA900300';
const parent = grantYear(10_400_002, CENTER, 2023, { award_amount: 3_000_000 });
const earlierParent = grantYear(10_400_001, CENTER, 2022, { award_amount: 2_500_000 });

/** Subprojects of both years, in the order the source would hand them out unsorted. */
const cores = [
  grantYear(10_400_011, CENTER, 2022, { award_amount: 100_000, subproject_id: '5001' }),
  grantYear(10_400_012, CENTER, 2023, { award_amount: 110_000, subproject_id: '5001' }),
  grantYear(10_400_013, CENTER, 2023, { award_amount: null, subproject_id: '5002' }),
];
const center = [earlierParent, parent, ...cores];

/** Links of the center with consecutive PMIDs from `from`. */
const linksOf = (count: number, from = 30_000_001) =>
  Array.from({ length: count }, (_, index) =>
    publicationRow({ applid: 10_400_002, coreproject: CENTER, pmid: from + index }),
  );

describe('requests', () => {
  it('for a number are its history, the record, the subprojects, and the articles', async () => {
    serve(nih, { projects: center, links: linksOf(2) });
    await getProject(CENTER, { include_subprojects: true });
    expect(askedOf(nih)).toEqual([
      {
        from: 'projects',
        criteria: {
          project_num_split: { ic_code: 'CA', serial_num: '900300' },
          exclude_subprojects: true,
        },
        offset: 0,
        limit: 500,
      },
      { from: 'projects', criteria: { appl_ids: [10_400_002] }, offset: 0, limit: 1 },
      {
        from: 'projects',
        criteria: { project_nums: [CENTER], sub_project_only: true },
        offset: 0,
        limit: 25,
      },
      { from: 'publications', criteria: { core_project_nums: [CENTER] }, offset: 0, limit: 25 },
    ]);
    expect(nih.requests.map(({ body }) => [body.sort_field, body.sort_order])).toEqual([
      ['appl_id', 'asc'],
      [undefined, undefined],
      ['fiscal_year', 'desc'],
      ['pmid', 'desc'],
    ]);
    // One at a time: a call holds a single place in the shared queue.
    expect(nih.requests.map(({ atMs }) => atMs)).toEqual([0, 1100, 2200, 3300]);
  });

  it('for an appl_id start with the record', async () => {
    serve(nih, { projects: center });
    await getProject('10400001', { include_subprojects: true });
    expect(askedOf(nih).map(({ criteria }) => Object.keys(criteria)[0])).toEqual([
      'appl_ids',
      'project_num_split',
      'project_nums',
      'core_project_nums',
    ]);
  });

  it('never ask for the thirty kilobytes of terms', async () => {
    serve(nih, { projects: center });
    await getProject(CENTER, { include_subprojects: true });
    const fields = nih.requests.map(({ body }) => body.include_fields ?? []);
    expect(fields.slice(0, 3).every((names) => names.includes('ApplId'))).toBe(true);
    expect(fields.flat()).not.toContain('Terms');
    // The narrative of every past year would be read for nothing.
    expect(fields[0]).not.toContain('AbstractText');
    expect(fields[1]).toContain('AbstractText');
  });
});

describe('subprojects', () => {
  it('cover every year, the latest first', async () => {
    serve(nih, { projects: center });
    const { subprojects, totals, truncated, notice } = await getProject(CENTER, {
      include_subprojects: true,
    });
    expect(subprojects).toEqual({
      total: 3,
      shown: 3,
      items: [
        {
          appl_id: 10_400_012,
          subproject_id: '5001',
          fiscal_year: 2023,
          title: 'P30CA900300 in 2023',
          award_amount: 110_000,
        },
        {
          appl_id: 10_400_013,
          subproject_id: '5002',
          fiscal_year: 2023,
          title: 'P30CA900300 in 2023',
          award_amount: null,
        },
        {
          appl_id: 10_400_011,
          subproject_id: '5001',
          fiscal_year: 2022,
          title: 'P30CA900300 in 2022',
          award_amount: 100_000,
        },
      ],
    });
    // The two parent awards alone.
    expect(totals).toMatchObject({ award_years: 2, total_award_amount: 5_500_000 });
    expect(truncated).toBe(false);
    expect(notice).toBeUndefined();
  });

  it('cut at their limit say how to read the rest', async () => {
    serve(nih, { projects: center });
    const { notice, subprojects, truncated } = await getProject(CENTER, {
      include_publications: false,
      include_subprojects: true,
      subproject_limit: 2,
    });
    expect(subprojects).toMatchObject({ total: 3, shown: 2 });
    expect(subprojects?.items).toHaveLength(2);
    expect(truncated).toBe(true);
    expect(notice).toMatch(/^3 subprojects are on record\./);
    expect(notice).toContain('nihreporter_search_projects with project_nums ["P30CA900300"]');
    expect(notice).toContain('include_subprojects');
  });

  it('are null and cost nothing when not asked for', async () => {
    serve(nih, { projects: center });
    const { subprojects, truncated } = await getProject(CENTER, { include_publications: false });
    expect(subprojects).toBeNull();
    expect(truncated).toBe(false);
    expect(nih.requests).toHaveLength(2);
  });

  it('of a grant without any are an empty list and not null', async () => {
    serve(nih, { projects: [parent] });
    const { subprojects, truncated, text } = await getProject(CENTER, {
      include_subprojects: true,
    });
    expect(subprojects).toEqual({ total: 0, shown: 0, items: [] });
    expect(truncated).toBe(false);
    expect(text).toContain('0 of 0 shown');
  });
});

describe('linked articles', () => {
  it('are listed newest first', async () => {
    serve(nih, { projects: center, links: linksOf(3) });
    const { notice, publications, truncated } = await getProject(CENTER);
    expect(publications).toEqual({
      total_links: 3,
      reachable_links: 3,
      pmids: [30_000_003, 30_000_002, 30_000_001],
      next_offset: null,
    });
    expect({ notice, truncated }).toEqual({ notice: undefined, truncated: false });
  });

  it('beyond the limit continue in the links tool, with no article lost or repeated', async () => {
    serve(nih, { projects: center, links: linksOf(60) });
    const { notice, publications, truncated } = await getProject(CENTER);
    expect(publications?.pmids).toHaveLength(25);
    expect(publications).toMatchObject({ total_links: 60, reachable_links: 60, next_offset: 25 });
    expect(publications?.pmids.slice(-1)).toEqual([30_000_036]);
    expect(truncated).toBe(true);
    expect(notice).toBe(
      '60 PMIDs are linked. Continue with nihreporter_get_publication_links, projects ["P30CA900300"], offset 25.',
    );

    const rest = await getLinks({ projects: [CENTER], offset: 25, limit: 10 });
    expect(rest.projects[0]?.pmids).toEqual([
      30_000_035, 30_000_034, 30_000_033, 30_000_032, 30_000_031, 30_000_030, 30_000_029,
      30_000_028, 30_000_027, 30_000_026,
    ]);
    expect(rest.projects[0]?.next_offset).toBe(35);
  });

  it('are null and cost nothing when declined', async () => {
    serve(nih, { projects: center, links: linksOf(3) });
    const { publications, text } = await getProject(CENTER, { include_publications: false });
    expect(publications).toBeNull();
    expect(text).toMatch(/### Linked articles\n\nNot listed\./);
    expect(askedOf(nih).map(({ from }) => from)).toEqual(['projects', 'projects']);
  });

  it('of a grant without any are zero and not null', async () => {
    serve(nih, { projects: center });
    const { publications, truncated } = await getProject(CENTER);
    expect(publications).toEqual({
      total_links: 0,
      reachable_links: 0,
      pmids: [],
      next_offset: null,
    });
    expect(truncated).toBe(false);
  });

  it('past the newest 10,000 are counted but not reachable', async () => {
    serve(nih, { projects: center, links: linksOf(10_050) });
    const { publications, truncated } = await getProject(CENTER, { publication_limit: 500 });
    expect(publications).toMatchObject({
      total_links: 10_050,
      reachable_links: 10_000,
      next_offset: 500,
    });
    expect(truncated).toBe(true);
  });
});

describe('both lists cut at once', () => {
  it('get a notice each', async () => {
    serve(nih, { projects: center, links: linksOf(4) });
    const { notice } = await getProject(CENTER, {
      include_subprojects: true,
      publication_limit: 3,
      subproject_limit: 1,
    });
    expect(notice).toContain('3 subprojects are on record.');
    expect(notice).toContain('4 PMIDs are linked.');
    expect(notice).toContain('offset 3.');
  });
});

describe('counts above their caps', () => {
  it('are served at the caps, and both are reported', async () => {
    serve(nih, { projects: center, links: linksOf(4) });
    const { clamped } = await getProject(CENTER, {
      include_subprojects: true,
      publication_limit: 501,
      subproject_limit: 9000,
    });
    expect(clamped).toEqual([
      { input: 'subproject_limit', requested: 9000, applied: 500 },
      { input: 'publication_limit', requested: 501, applied: 500 },
    ]);
    expect(askedOf(nih).map(({ limit }) => limit)).toEqual([500, 1, 500, 500]);
  });
});

describe('a long history', () => {
  const NUMBER = '75N99999C00001';
  /** Award-years of one contract, a thousand dollars each. The latest has the highest appl_id. */
  const years = (count: number): SourceProject[] =>
    Array.from({ length: count }, (_, index) =>
      contractYear(10_500_000 + index, NUMBER, 1985 + Math.floor(index / 60), {
        award_amount: 1000,
      }),
    );

  it('of more than 500 award-years is read whole', async () => {
    serve(nih, { projects: years(620) });
    const { funding_history, project, totals, truncated } = await getProject(NUMBER, {
      include_publications: false,
    });
    expect(funding_history).toHaveLength(620);
    expect(new Set(funding_history.map(({ appl_id }) => appl_id)).size).toBe(620);
    expect(funding_history[0]?.appl_id).toBe(10_500_619);
    expect(project?.appl_id).toBe(10_500_619);
    expect(totals).toMatchObject({ award_years: 620, total_award_amount: 620_000 });
    expect(truncated).toBe(false);
    expect(askedOf(nih).map(({ offset }) => offset)).toEqual([0, 500, 0]);
  });

  it('of 2,000 award-years is still totalled', async () => {
    serve(nih, { projects: years(2000) });
    const { funding_history, totals, truncated } = await getProject(NUMBER, {
      include_publications: false,
    });
    expect(funding_history).toHaveLength(2000);
    expect(totals?.total_award_amount).toBe(2_000_000);
    expect(truncated).toBe(false);
    expect(nih.requests).toHaveLength(5);
  });

  it('of 2,001 is not totalled, and says so', async () => {
    serve(nih, { projects: years(2001) });
    const { found, funding_history, guidance, text, totals, truncated } = await getProject(NUMBER, {
      include_publications: false,
    });
    expect({ found, totals, truncated }).toEqual({ found: true, totals: null, truncated: true });
    expect(funding_history.length).toBeLessThan(2001);
    expect(guidance).toMatch(/2,?001 award-years.*incomplete.*totals are left out/);
    expect(text).toMatch(/### Totals over the funding history\n\nNone\./);
  });
});
