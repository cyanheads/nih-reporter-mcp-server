/**
 * @fileoverview Reading a whole set of links: where it stops, and when it may call the set complete.
 * @module tests/services/reporter/read-all-links.test
 */

import { describe, expect, it } from 'vitest';
import { readAllLinks } from '@/services/reporter/read-all-links.js';
import { publicationRow, publicationRows } from '../../fixtures/source-rows.js';
import { openCall } from '../../helpers/calls.js';
import { rejectionOf, settle, useFakeClock } from '../../helpers/fake-clock.js';
import { useFakeNih } from '../../helpers/fake-nih.js';

useFakeClock();
const nih = useFakeNih();

const read = (maxLinks: number) =>
  settle(readAllLinks({ core_project_nums: ['R01CA900001'] }, maxLinks, openCall()));
const offsets = () => nih.requests.map(({ body }) => body.offset);

describe('readAllLinks', () => {
  it.each([
    { count: 0, pages: [0] },
    { count: 499, pages: [0] },
    { count: 500, pages: [0] },
    { count: 501, pages: [0, 500] },
    { count: 1000, pages: [0, 500] },
  ])('reads all $count links in pages $pages', async ({ count, pages }) => {
    nih.publications(publicationRows(count));
    const { complete, links, total } = await read(1000);
    expect({ complete, read: links.length, total }).toEqual({
      complete: true,
      read: count,
      total: count,
    });
    expect(new Set(links.map(({ pmid }) => pmid)).size).toBe(count);
    expect(offsets()).toEqual(pages);
  });

  it('stops after the first page of a set above the maximum', async () => {
    nih.publications(publicationRows(1001));
    const { complete, links, total } = await read(1000);
    expect({ complete, read: links.length, total }).toEqual({
      complete: false,
      read: 500,
      total: 1001,
    });
    expect(offsets()).toEqual([0]);
  });

  it('is incomplete when a link repeats across pages, since another is missing in its place', async () => {
    const rows = publicationRows(600);
    nih.next(
      { body: { meta: { total: 600 }, results: rows.slice(0, 500) } },
      { body: { meta: { total: 600 }, results: rows.slice(499, 599) } },
    );
    const { complete, links } = await read(1000);
    expect(complete).toBe(false);
    expect(links).toHaveLength(599);
  });

  it('tells the links of one article to two grants apart', async () => {
    nih.publications([
      publicationRow({ coreproject: 'R01CA900001', pmid: 7 }),
      publicationRow({ coreproject: 'R01CA900002', pmid: 7 }),
    ]);
    const { complete, links } = await read(1000);
    expect(complete).toBe(true);
    expect(links).toHaveLength(2);
  });

  it('fails when a later page does', async () => {
    nih.publications(publicationRows(600));
    nih.next({ body: { meta: { total: 600 }, results: publicationRows(500) } }, { status: 403 });
    const failed = readAllLinks({ core_project_nums: ['R01CA900001'] }, 1000, openCall());
    expect((await settle(rejectionOf(failed))).data?.reason).toBe('upstream_refused');
  });
});
