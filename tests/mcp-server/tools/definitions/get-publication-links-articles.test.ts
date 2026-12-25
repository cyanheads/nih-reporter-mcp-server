/**
 * @fileoverview The links tool asked about articles: the grants of each one, joined to their latest awards,
 * what it may say about an article it found no link for, and how a long list is read over several calls.
 * @module tests/mcp-server/tools/definitions/get-publication-links-articles.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { grantYear, organization, person } from '../../../fixtures/lookup-rows.js';
import { publicationRow } from '../../../fixtures/source-rows.js';
import { cpuStopwatch } from '../../../helpers/cpu.js';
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
import { textOf } from '../../../helpers/markdown.js';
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
    expect(answer.text).toContain('- **Unlinked PMIDs:** 1, 2');
    expect(answer.text).not.toContain('### PMID 1');
    expect(answer.text).not.toContain('### PMID 2');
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
    expect(text).toContain('- **Unlinked PMIDs:** 12345678');
    expect(text).not.toContain('### PMID 12345678');
    expect(text).toMatch(/### PMID 33000002\n\n\*\*Linked to a grant:\*\* yes/);
  });

  it('still renders an unlinked article section if its PMID is absent from unlinked_pmids', () => {
    const content =
      TOOLS.links.format?.({
        projects: [],
        articles: [{ pmid: 99_999_999, linked: false, grants: [] }],
        unlinked_pmids: [],
        deferred: [],
        truncated: false,
      }) ?? [];
    expect(textOf({ content })).toMatch(/### PMID 99999999\n\n\*\*Linked to a grant:\*\* no/);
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

describe('a list of articles', () => {
  /** `count` consecutive PMIDs, as a caller types them. */
  const pmidsFrom = (first: number, count: number) =>
    Array.from({ length: count }, (_, index) => String(first + index));

  /** A link from one grant to each of `count` consecutive articles. */
  const linksFrom = (first: number, count: number) =>
    pmidsFrom(first, count).map((pmid) =>
      publicationRow({ applid: 10_700_001, coreproject: 'R01CA900700', pmid: Number(pmid) }),
    );

  const walk = (pmids: string[]) => followDeferred(pmids, 20, (left) => getLinks({ pmids: left }));

  it('of 100 is read whole, and nothing is said about it', async () => {
    serve(nih, { links: linksFrom(35_000_001, 100), projects: awards });
    const { articles, deferred, notice, truncated } = await getLinks({
      pmids: pmidsFrom(35_000_001, 100),
    });
    expect(articles).toHaveLength(100);
    expect(articles.at(-1)).toEqual({ pmid: 35_000_100, linked: true, grants: [R01] });
    expect({ deferred, notice, truncated }).toEqual({
      deferred: [],
      notice: undefined,
      truncated: false,
    });
  });

  it('of 100 is told how many have no link', async () => {
    serve(nih, { links: linksFrom(35_000_001, 97), projects: awards });
    const { notice, unlinked_pmids } = await getLinks({ pmids: pmidsFrom(35_000_001, 100) });
    expect(unlinked_pmids).toEqual([35_000_098, 35_000_099, 35_000_100]);
    expect(notice).toBe(
      "RePORTER links no grant to 3 of these articles. That isn't evidence that NIH didn't fund them.",
    );
  });

  it('of 250 is covered once by three calls', async () => {
    serve(nih, { links: linksFrom(35_000_001, 250), projects: awards });
    const pmids = pmidsFrom(35_000_001, 250);
    const answers = await walk(pmids);

    expect(answers.map(({ articles }) => articles.length)).toEqual([100, 100, 50]);
    expect(answers.map(({ deferred }) => deferred)).toEqual([
      pmids.slice(100),
      pmids.slice(200),
      [],
    ]);
    expect(answers.map(({ truncated }) => truncated)).toEqual([true, true, false]);
    expect(answers.map(({ notice }) => notice)).toEqual([
      'This call covers the first 100 of 250 distinct articles and leaves 150 in deferred. Send deferred back as pmids until it comes back empty.',
      'This call covers the first 100 of 150 distinct articles and leaves 50 in deferred. Send deferred back as pmids until it comes back empty.',
      undefined,
    ]);
    expect(answers.flatMap(({ articles }) => articles.map(({ pmid }) => String(pmid)))).toEqual(
      pmids,
    );
    expect(answers.flatMap(({ articles }) => articles).every(({ linked }) => linked)).toBe(true);
    // Each call asks for its own hundred and the one grant behind them.
    expect(askedOf(nih).map(({ criteria }) => criteria.pmids ?? criteria.appl_ids)).toEqual([
      pmids.slice(0, 100).map(Number),
      [10_700_001],
      pmids.slice(100, 200).map(Number),
      pmids.slice(200).map(Number),
    ]);
  });

  it('of 101 defers the last one, on both surfaces', async () => {
    serve(nih, { links: linksFrom(35_000_001, 101), projects: awards });
    const { articles, deferred, notice, text, truncated } = await getLinks({
      pmids: pmidsFrom(35_000_001, 101),
    });
    expect(articles).toHaveLength(100);
    expect(deferred).toEqual(['35000101']);
    expect(truncated).toBe(true);
    expect(notice).toMatch(/first 100 of 101 distinct articles and leaves 1 in deferred/);
    expect(text).toContain('- **Articles looked up:** 100\n');
    expect(text).toContain('- **Deferred:** 35000101\n');
  });

  it('counts an article once, however often and in whatever form it is written', async () => {
    serve(nih, { links: linksFrom(35_000_001, 101), projects: awards });
    const copies = await getLinks({ pmids: Array.from({ length: 101 }, () => '35000001') });
    expect(copies.articles).toHaveLength(1);
    expect(copies).toMatchObject({ deferred: [], truncated: false });
    expect(copies.notice).toBeUndefined();

    const respelled = await getLinks({
      pmids: [
        'PMID: 35000001',
        ...pmidsFrom(35_000_002, 99),
        '',
        '35000001',
        'https://pubmed.ncbi.nlm.nih.gov/35000100/',
      ],
    });
    expect(respelled.articles).toHaveLength(100);
    expect(respelled).toMatchObject({ deferred: [], truncated: false });
    expect(respelled.notice).toBeUndefined();
  });

  it('defers each article once, as it was first written and in the order given', async () => {
    serve(nih, { links: linksFrom(35_000_001, 100), projects: awards });
    const { deferred, notice } = await getLinks({
      pmids: [
        ...pmidsFrom(35_000_001, 60),
        'https://pubmed.ncbi.nlm.nih.gov/35000400/?from=a|b',
        '35000001',
        ...pmidsFrom(35_000_061, 39),
        'PMID: 35000300',
        '35000300',
        ' ',
        'pubmed.ncbi.nlm.nih.gov/35000200/',
        '35000400',
        'pmid 35000300',
        '035000200',
      ],
    });
    expect(deferred).toEqual(['PMID: 35000300', 'pubmed.ncbi.nlm.nih.gov/35000200/']);
    expect(notice).toMatch(/first 100 of 102 distinct articles and leaves 2 in deferred/);
  });

  it('written as numbers is read and deferred the same', async () => {
    serve(nih, { links: linksFrom(35_000_001, 102), projects: awards });
    const { articles, deferred } = await getLinks({
      pmids: pmidsFrom(35_000_001, 102).map(Number) as unknown as string[],
    });
    expect(articles).toHaveLength(100);
    expect(deferred).toEqual(['35000101', '35000102']);
  });

  it('never calls a deferred article unlinked', async () => {
    serve(nih, { links: linksFrom(35_000_001, 1), projects: awards });
    const { articles, deferred, notice, text, unlinked_pmids } = await getLinks({
      pmids: pmidsFrom(35_000_001, 130),
    });
    expect(unlinked_pmids).toEqual(pmidsFrom(35_000_002, 99).map(Number));
    expect(deferred).toEqual(pmidsFrom(35_000_101, 30));
    expect(articles.some(({ pmid }) => pmid > 35_000_100)).toBe(false);
    expect(notice).toBe(
      "This call covers the first 100 of 130 distinct articles and leaves 30 in deferred. Send deferred back as pmids until it comes back empty. RePORTER links no grant to 99 of the 100 articles looked up. That isn't evidence that NIH didn't fund them.",
    );
    expect(text).not.toContain('### PMID 35000101');
  });

  it('says which articles to send again when a link of the first hundred is missing', async () => {
    serve(nih, { links: linksFrom(35_000_001, 120), projects: awards });
    // NIH counts one more link than it returns.
    nih.next({ body: { meta: { total: 101 }, results: linksFrom(35_000_001, 100) } });
    const first = await getLinks({ pmids: pmidsFrom(35_000_001, 120) });
    expect(first.truncated).toBe(true);
    expect(first.notice).toBe(
      'This call covers the first 100 of 120 distinct articles and leaves 20 in deferred. Send deferred back as pmids until it comes back empty. RePORTER counts 101 links for the 100 articles looked up and 100 could be read, so grants may be missing here. Send those 100 again in smaller groups.',
    );

    // Without a rest to send, the advice is about the whole list.
    nih.next({ body: { meta: { total: 21 }, results: linksFrom(35_000_101, 20) } });
    const rest = await getLinks({ pmids: first.deferred });
    expect(rest).toMatchObject({ deferred: [], truncated: true });
    expect(rest.notice).toBe(
      'RePORTER counts 21 links for these articles and 20 could be read, so grants may be missing here. Send fewer PMIDs in a call.',
    );
  });

  it('says nothing of limit and offset, which it takes no notice of', async () => {
    serve(nih, { links: linksFrom(35_000_001, 101), projects: awards });
    const { notice } = await getLinks({
      pmids: pmidsFrom(35_000_001, 101),
      limit: 7,
      offset: 20_000,
    });
    expect(notice).toMatch(/leaves 1 in deferred/);
    expect(notice).not.toMatch(/limit|offset/);
  });

  it.each(['PMC3531190', '35001000x'])(
    'that ends in %s fails before any request, though its place is past the first hundred',
    async (unreadable) => {
      const { data, message } = await failureOf(TOOLS.links, {
        pmids: [...pmidsFrom(35_000_001, 997), unreadable, '35000001', unreadable],
      });
      expect(data.reason).toBe('invalid_identifier');
      expect(message).toBe(`Can't be read as a PubMed id: "${unreadable}".`);
      expect(nih.requests).toHaveLength(0);
    },
  );

  describe.each(MODES)('at its longest, $mode', ({ tools }) => {
    const addresses = pmidsFrom(35_000_001, 1000).map(
      (pmid) => `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    );

    it('is taken whole, and what is deferred is cut on neither surface', async () => {
      serve(nih, { links: linksFrom(35_000_001, 1000), projects: awards });
      const result = await settle(
        // A blank is no entry.
        runToolContract(tools.links, { pmids: [...addresses, ' '] } as never),
      );
      expect(missingFrom(result)).toEqual([]);
      const answer = tools.links.output.parse(result.structuredContent);
      expect(answer.articles.map(({ pmid }) => String(pmid))).toEqual(pmidsFrom(35_000_001, 100));
      expect(answer.deferred).toEqual(addresses.slice(100));
      const line = /\*\*Deferred:\*\* (.*)/.exec(textOf(result))?.[1];
      expect(line?.split(', ')).toEqual(addresses.slice(100));
    });

    it('is refused with one more, repeats included', async () => {
      const failure = await failureOf(tools.links, { pmids: [...addresses, '35000001'] });
      expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(failure.message).toMatch(/pmids.*<=1000 items/);
      expect(nih.requests).toHaveLength(0);
    });
  });

  // Measured as processor time, which other work on the machine doesn't add to.
  it.each([
    ['spaces after PMID', `PMID${' '.repeat(80_000)}x`],
    ['spaces around a colon', `PMID${' '.repeat(40_000)}:${' '.repeat(40_000)}x`],
    ['digits', '1'.repeat(80_000)],
    ['an address without an end', `pubmed.ncbi.nlm.nih.gov/1/${'a'.repeat(80_000)}\nx`],
  ])('is refused at once when an entry holds 80,000 characters of %s', async (_name, entry) => {
    const cpuMs = cpuStopwatch();
    const { data } = await failureOf(TOOLS.links, { pmids: ['35000001', entry] });
    expect(data.reason).toBe('invalid_identifier');
    expect(cpuMs()).toBeLessThan(500);
  });
});
