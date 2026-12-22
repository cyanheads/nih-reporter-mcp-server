/**
 * @fileoverview The links tool asked about articles: the grants of each one, joined to their latest awards,
 * and what it may say about an article it found no link for.
 * @module tests/mcp-server/tools/definitions/get-publication-links-articles.test
 */

import { describe, expect, it } from 'vitest';
import { grantYear, organization, person } from '../../../fixtures/lookup-rows.js';
import { publicationRow } from '../../../fixtures/source-rows.js';
import { useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import { failureOf, getLinks, TOOLS } from '../../../helpers/lookup-tools.js';
import { askedOf, serve } from '../../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

const awards = [
  grantYear(10_700_001, 'R01CA900700', 2022, {
    organization: organization('WESTERMOOR | INSTITUTE', '9900700'),
    principal_investigators: [
      person('Teofil', 'Umberlisk', 99_000_002, { isContact: false }),
      person('Quillon', 'Marrowby', 99_000_001),
    ],
    project_title: 'A *bold* title',
  }),
  grantYear(10_700_002, 'K01DA900701', 2021, {
    agency_ic_admin: null,
    organization: null,
    principal_investigators: [person('Sunniva', 'Orrick', 99_000_003, { isContact: false })],
    project_title: null,
  }),
];

const links = [
  publicationRow({ applid: 10_700_001, coreproject: 'R01CA900700', pmid: 33_000_001 }),
  publicationRow({ applid: 10_700_002, coreproject: 'K01DA900701', pmid: 33_000_001 }),
  // The application this link names is not among the awards.
  publicationRow({ applid: 10_700_099, coreproject: 'T32DA900702', pmid: 33_000_001 }),
  publicationRow({ applid: 10_700_001, coreproject: 'R01CA900700', pmid: 33_000_002 }),
];

const R01 = {
  core_project_num: 'R01CA900700',
  latest_appl_id: 10_700_001,
  latest_fiscal_year: 2022,
  title: 'A *bold* title',
  contact_pi: 'Quillon Marrowby',
  organization: 'WESTERMOOR | INSTITUTE',
  administering_ic: 'NCI',
};

describe('articles', () => {
  it('come in the order given, each with every grant linked to it', async () => {
    serve(nih, { links, projects: awards });
    const answer = await getLinks({ pmids: ['33000002', '33000001'] });
    expect(answer.articles).toEqual([
      { pmid: 33_000_002, linked: true, grants: [R01] },
      {
        pmid: 33_000_001,
        linked: true,
        grants: [
          {
            core_project_num: 'K01DA900701',
            latest_appl_id: 10_700_002,
            latest_fiscal_year: 2021,
            title: null,
            contact_pi: null,
            organization: null,
            administering_ic: null,
          },
          R01,
          // It keeps what the link itself says, and nothing is made up for the rest.
          {
            core_project_num: 'T32DA900702',
            latest_appl_id: 10_700_099,
            latest_fiscal_year: null,
            title: null,
            contact_pi: null,
            organization: null,
            administering_ic: null,
          },
        ],
      },
    ]);
    expect(answer).toMatchObject({
      projects: [],
      unlinked_pmids: [],
      deferred: [],
      truncated: false,
    });
    expect(answer.notice).toBeUndefined();
  });

  it('take one request for the links and one for the distinct grants', async () => {
    serve(nih, { links, projects: awards });
    await getLinks({ pmids: ['33000001', '33000002'] });
    expect(askedOf(nih)).toEqual([
      {
        from: 'publications',
        criteria: { pmids: [33_000_001, 33_000_002] },
        offset: 0,
        limit: 500,
      },
      {
        from: 'projects',
        criteria: { appl_ids: [10_700_001, 10_700_002, 10_700_099] },
        offset: 0,
        limit: 500,
      },
    ]);
  });

  it('with no link are a result, and no request looks for their grants', async () => {
    serve(nih, { links, projects: awards });
    const answer = await getLinks({ pmids: ['1', '2'] });
    expect(answer.articles).toEqual([
      { pmid: 1, linked: false, grants: [] },
      { pmid: 2, linked: false, grants: [] },
    ]);
    expect(answer.unlinked_pmids).toEqual([1, 2]);
    expect(answer.truncated).toBe(false);
    expect(answer.notice).toMatch(/links no grant to .*isn't evidence that NIH didn't fund/);
    expect(nih.requests).toHaveLength(1);
  });

  it('with and without links are told apart', async () => {
    serve(nih, { links, projects: awards });
    const { articles, notice, text, unlinked_pmids } = await getLinks({
      pmids: ['33000002', '12345678'],
    });
    expect(articles.map(({ linked }) => linked)).toEqual([true, false]);
    expect(unlinked_pmids).toEqual([12_345_678]);
    expect(notice).toMatch(/links no grant to .*isn't evidence that NIH didn't fund it/);
    expect(text).toMatch(/### PMID 12345678\n\n\*\*Linked to a grant:\*\* no/);
    expect(text).toMatch(/### PMID 33000002\n\n\*\*Linked to a grant:\*\* yes/);
  });

  it.each([
    'PMID: 33000002',
    'pmid 33000002',
    'PMID:33000002',
    'https://pubmed.ncbi.nlm.nih.gov/33000002/',
    'http://pubmed.ncbi.nlm.nih.gov/33000002?from_term=x',
    'pubmed.ncbi.nlm.nih.gov/33000002',
    '033000002',
    33_000_002 as unknown as string,
  ])('are read from %s', async (pmid) => {
    serve(nih, { links, projects: awards });
    const { articles } = await getLinks({ pmids: [pmid] });
    expect(articles.map((article) => [article.pmid, article.linked])).toEqual([[33_000_002, true]]);
  });

  it('written twice are looked up and listed once', async () => {
    serve(nih, { links, projects: awards });
    const { articles } = await getLinks({ pmids: ['33000002', 'PMID: 33000002'] });
    expect(articles).toHaveLength(1);
    expect(nih.requests[0]?.body.criteria).toEqual({ pmids: [33_000_002] });
  });

  it.each([
    'PMC3531190',
    '10.1000/invented.1',
    '0',
    '3300000200',
    '33000002.5',
    '-33000002',
    'https://pubmed.ncbi.nlm.nih.gov/?term=33000002',
    'https://attacker.example/pubmed.ncbi.nlm.nih.gov/33000002',
  ])('are never guessed from %s', async (pmid) => {
    const { data, message } = await failureOf(TOOLS.links, { pmids: ['33000002', pmid] });
    expect(data.reason).toBe('invalid_identifier');
    expect(message).toContain(`"${pmid}"`);
    expect(message).not.toContain('"33000002"');
    expect(nih.requests).toHaveLength(0);
  });

  it('take no notice of limit and offset', async () => {
    serve(nih, { links, projects: awards });
    const { articles, truncated } = await getLinks({
      pmids: ['33000001'],
      limit: 1,
      offset: 20_000,
    });
    expect(articles[0]?.grants).toHaveLength(3);
    expect(truncated).toBe(false);
  });
});

describe('more than one page of links', () => {
  /** `count` grants of one article each `perArticle`, with consecutive serial numbers and applications. */
  const crowd = (count: number, perArticle: number) =>
    Array.from({ length: count }, (_, index) =>
      publicationRow({
        applid: 10_800_000 + index,
        coreproject: `R01CA${800_000 + index}`,
        pmid: 34_000_000 + Math.floor(index / perArticle),
      }),
    );

  it('is read to the end, and so are the grants behind it', async () => {
    serve(nih, {
      links: crowd(1100, 11),
      projects: Array.from({ length: 1100 }, (_, index) =>
        grantYear(10_800_000 + index, `R01CA${800_000 + index}`, 2020),
      ),
    });
    const { articles, truncated, unlinked_pmids } = await getLinks({
      pmids: Array.from({ length: 100 }, (_, index) => String(34_000_000 + index)),
    });
    expect(articles).toHaveLength(100);
    expect(articles.every(({ grants }) => grants.length === 11)).toBe(true);
    expect(
      articles.flatMap(({ grants }) => grants).every((grant) => grant.latest_fiscal_year === 2020),
    ).toBe(true);
    expect({ truncated, unlinked_pmids }).toEqual({ truncated: false, unlinked_pmids: [] });
    expect(askedOf(nih).map(({ from, offset }) => [from, offset])).toEqual([
      ['publications', 0],
      ['publications', 500],
      ['publications', 1000],
      ['projects', 0],
      ['projects', 0],
      ['projects', 0],
    ]);
    const asked = nih.requests.slice(3).map(({ body }) => body.criteria.appl_ids as number[]);
    expect(asked.map(({ length }) => length)).toEqual([500, 500, 100]);
    expect(new Set(asked.flat()).size).toBe(1100);
  });

  it('that hides a link behind a tie never calls its article unlinked', async () => {
    // 600 links: 599 of one article, and one of an older article that belongs at the end of page two.
    const all = [
      ...crowd(599, 599),
      publicationRow({ applid: 10_800_000, coreproject: 'R01CA800000', pmid: 33_999_999 }),
    ];
    const page = (rows: typeof all) => ({ body: { meta: { total: 600 }, results: rows } });
    serve(nih, { links: all });
    // The tie at the edge repeats the last link of page one and pushes the older article off page two.
    nih.next(page(all.slice(0, 500)), page(all.slice(499, 599)));
    const { articles, notice, text, truncated, unlinked_pmids } = await getLinks({
      pmids: ['34000000', '33999999', '1'],
    });
    expect(articles.map(({ grants, linked, pmid }) => [pmid, linked, grants.length])).toEqual([
      [34_000_000, true, 599],
      [33_999_999, null, 0],
      [1, null, 0],
    ]);
    expect(unlinked_pmids).toEqual([]);
    expect(truncated).toBe(true);
    expect(notice).toContain('600');
    expect(notice).toContain('599');
    expect(notice).toMatch(/send fewer PMIDs/i);
    expect(text).toMatch(/### PMID 33999999\n\n\*\*Linked to a grant:\*\* unknown/);
  });
});
