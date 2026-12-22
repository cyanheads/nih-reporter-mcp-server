/**
 * @fileoverview What a canvas holds after cohorts are merged onto it: each award-year once, the newer copy of
 * it, and the subproject rule applied to all of them together.
 * @module tests/services/funding/funding-store-merge.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import type { AwardRow } from '@/services/funding/award-row.js';
import type { CohortPosition, StagedData } from '@/services/funding/funding-store.js';
import { FULL_SOURCE_ROW } from '../../fixtures/full-project.js';
import { centerRow, fundedRow, paidBy, subprojectRow } from '../../fixtures/funded-rows.js';
import type { SourceProject } from '../../fixtures/source-rows.js';
import { award } from '../../helpers/award-rows.js';
import { openCall } from '../../helpers/calls.js';
import { fundingStore, recordWrites, useCanvas } from '../../helpers/canvas.js';
import { rowsOf } from '../../helpers/funding-tools.js';

useCanvas();

const ctx = createMockContext();
const A = 'a'.repeat(12);
const B = 'b'.repeat(12);

const awards = (...rows: SourceProject[]): AwardRow[] => rows.map((row) => award(row));

/** A canvas and the few things these tests do with it. */
async function newCanvas() {
  const store = fundingStore();
  const canvas = await store.create(ctx);
  return {
    /** Adds rows to a cohort. It is complete with them unless more are said to match. */
    merge: (
      cohort_id: string,
      rows: readonly AwardRow[],
      {
        matched = rows.length,
        resumedFrom = null,
      }: { matched?: number; resumedFrom?: { lastApplId: number; rowsRead: number } | null } = {},
    ): Promise<StagedData> =>
      store.merge(
        canvas,
        { cohort_id, filters: [], matched_rows: matched, resumedFrom },
        rows,
        ctx,
      ),
    load: () => store.load(canvas, openCall()),
    position: (cohort_id: string): Promise<CohortPosition | null> =>
      store.position(canvas, cohort_id, openCall()),
    sql: (query: string) => rowsOf(canvas.canvasId, query),
  };
}

const idsOf = ({ rows }: StagedData) => [...rows.keys()];

const amounts = 'SELECT appl_id, award_amount FROM award_years ORDER BY appl_id';

describe('one cohort', () => {
  it('is staged as it was read, with every kind of value', async () => {
    const full = award(FULL_SOURCE_ROW);
    const empty = award({
      ...Object.fromEntries(Object.keys(fundedRow(1, 1)).map((field) => [field, null])),
      appl_id: 10_990_078,
      fiscal_year: 1990,
    });
    const { load, merge, sql } = await newCanvas();
    await merge(A, [full, empty]);

    // Funders come back by institute. Nothing reads meaning into their order.
    const byInstitute = { ...full, funders: full.funders.toReversed() };
    expect([...(await load()).rows.values()]).toEqual([byInstitute, empty]);
    expect(
      await sql(
        'SELECT appl_id, award_amount, is_active, project_start, org_name FROM award_years ORDER BY appl_id',
      ),
    ).toEqual([
      {
        appl_id: 10_990_077,
        award_amount: 1_234_567,
        is_active: true,
        project_start: '2011-04-02',
        org_name: 'WESTERMOOR MARINE INSTITUTE',
      },
      {
        appl_id: 10_990_078,
        award_amount: null,
        is_active: null,
        project_start: null,
        org_name: null,
      },
    ]);
  });

  it('changes nothing when it is merged a second time', async () => {
    const rows = awards(fundedRow(1001, 100), fundedRow(1002, 250));
    const { load, merge } = await newCanvas();
    const first = await merge(A, rows);
    const second = await merge(A, rows);
    expect(second).toEqual(first);
    expect(await load()).toEqual(first);
  });

  it('is empty, and complete, when nothing matched', async () => {
    const { merge, position, sql } = await newCanvas();
    expect((await merge(A, [])).tables).toEqual([
      { name: 'award_years', row_count: 0 },
      { name: 'award_year_ics', row_count: 0 },
      { name: 'cohorts', row_count: 1 },
      { name: 'cohort_members', row_count: 0 },
    ]);
    expect(await position(A)).toMatchObject({ complete: true, matchedRows: 0, rowsRead: 0 });
    expect(await sql('SELECT COUNT(*) AS n FROM award_years')).toEqual([{ n: '0' }]);
  });

  it('goes on from its last row until every matched one is there', async () => {
    const { load, merge, position } = await newCanvas();
    expect(await position(A)).toBeNull();

    await merge(A, awards(fundedRow(1001, 100), fundedRow(1002, 250)), { matched: 3 });
    expect(await position(A)).toEqual({
      complete: false,
      lastApplId: 1002,
      matchedRows: 3,
      rowsRead: 2,
    });

    await merge(A, awards(fundedRow(1005, 700)), {
      matched: 3,
      resumedFrom: { lastApplId: 1002, rowsRead: 2 },
    });
    expect(await position(A)).toEqual({
      complete: true,
      lastApplId: 1005,
      matchedRows: 3,
      rowsRead: 3,
    });
    expect((await load()).members.get(A)).toEqual([1001, 1002, 1005]);
    expect(await position(B)).toBeNull();
  });

  it('keeps its filters as JSON text, whatever is in them', async () => {
    const store = fundingStore();
    const canvas = await store.create(ctx);
    const filters = [
      { filter: 'text', values: [`it's "quoted"; DROP TABLE cohorts --`, 'naïve\n☃'] },
      { filter: 'fiscal_years', values: ['2023', '2024'] },
    ];
    await store.merge(
      canvas,
      { cohort_id: A, filters, matched_rows: 1, resumedFrom: null },
      awards(fundedRow(1001, 100)),
      ctx,
    );
    const [record] = await rowsOf(canvas.canvasId, 'SELECT * FROM cohorts');
    expect(record).toEqual({
      cohort_id: A,
      complete: true,
      filters: expect.any(String),
      matched_rows: 1,
      read_rows: 1,
    });
    expect(JSON.parse(String(record?.filters))).toEqual(filters);
    expect((await store.load(canvas, openCall())).cohorts.get(A)?.filters).toEqual(filters);
  });
});

describe('cohorts that overlap', () => {
  it('count a shared row once, and each keeps its own list', async () => {
    const { merge, sql } = await newCanvas();
    await merge(A, awards(fundedRow(1001, 100), fundedRow(1002, 250), fundedRow(1003, 700)));
    const both = await merge(B, awards(fundedRow(1003, 700), fundedRow(1004, 5)));

    expect(idsOf(both)).toEqual([1001, 1002, 1003, 1004]);
    expect([...both.cohorts.keys()]).toEqual([A, B]);
    expect(both.members).toEqual(
      new Map([
        [A, [1001, 1002, 1003]],
        [B, [1003, 1004]],
      ]),
    );
    expect(both.tables).toEqual([
      { name: 'award_years', row_count: 4 },
      { name: 'award_year_ics', row_count: 4 },
      { name: 'cohorts', row_count: 2 },
      { name: 'cohort_members', row_count: 5 },
    ]);
    expect(
      await sql('SELECT SUM(award_amount) AS dollars, COUNT(*) AS n FROM award_years'),
    ).toEqual([{ dollars: 1055, n: '4' }]);
    expect(
      await sql(
        'SELECT m.cohort_id, SUM(a.award_amount) AS dollars FROM cohort_members m JOIN award_years a USING (appl_id) GROUP BY 1 ORDER BY 1',
      ),
    ).toEqual([
      { cohort_id: A, dollars: 1050 },
      { cohort_id: B, dollars: 705 },
    ]);
  });

  it('take the newer copy of a row, funders included', async () => {
    const { merge, sql } = await newCanvas();
    await merge(
      A,
      awards(
        fundedRow(1001, 100),
        fundedRow(1002, 250, { agency_ic_fundings: [paidBy('NCI', 200), paidBy('NHLBI', 50)] }),
      ),
    );
    await merge(
      B,
      awards(fundedRow(1002, 175, { agency_ic_fundings: [paidBy('NIA', 175)], is_active: false })),
    );
    expect(await sql(amounts)).toEqual([
      { appl_id: 1001, award_amount: 100 },
      { appl_id: 1002, award_amount: 175 },
    ]);
    expect(
      await sql('SELECT appl_id, funding_ic, amount FROM award_year_ics ORDER BY appl_id'),
    ).toEqual([
      { appl_id: 1001, funding_ic: 'NCI', amount: 100 },
      { appl_id: 1002, funding_ic: 'NIA', amount: 175 },
    ]);
  });
});

describe('the subproject rule over a whole canvas', () => {
  const subprojects = () =>
    awards(
      subprojectRow(2001, 40, { agency_ic_fundings: [paidBy('NCI', 30), paidBy('NIA', 10)] }),
      subprojectRow(2002, 60),
    );

  it('uncounts subprojects once their parent arrives in another cohort', async () => {
    const { merge, sql } = await newCanvas();
    expect((await merge(A, subprojects())).tables).toContainEqual({
      name: 'award_years',
      row_count: 2,
    });
    expect(await sql(amounts)).toEqual([
      { appl_id: 2001, award_amount: 40 },
      { appl_id: 2002, award_amount: 60 },
    ]);

    const both = await merge(B, awards(centerRow(2009, 90)));
    expect(both.tables).toEqual([
      { name: 'award_years', row_count: 1 },
      { name: 'award_year_ics', row_count: 1 },
      { name: 'cohorts', row_count: 2 },
      { name: 'cohort_members', row_count: 3 },
    ]);
    expect(await sql(amounts)).toEqual([{ appl_id: 2009, award_amount: 90 }]);
    expect(await sql('SELECT appl_id, amount FROM award_year_ics')).toEqual([
      { appl_id: 2009, amount: 90 },
    ]);
    // They are still there for the cohort that read them.
    expect(both.members.get(A)).toEqual([2001, 2002]);
    expect(await sql('SELECT appl_id, counted FROM award_years_all ORDER BY appl_id')).toEqual([
      { appl_id: 2001, counted: false },
      { appl_id: 2002, counted: false },
      { appl_id: 2009, counted: true },
    ]);
  });

  it('counts them again when the parent leaves', async () => {
    const { merge, sql } = await newCanvas();
    await merge(A, subprojects());
    await merge(B, awards(centerRow(2009, 90)));
    await merge(B, awards(fundedRow(3001, 5)));
    expect(await sql(amounts)).toEqual([
      { appl_id: 2001, award_amount: 40 },
      { appl_id: 2002, award_amount: 60 },
      { appl_id: 3001, award_amount: 5 },
    ]);
  });
});

describe('a cohort read again from the start', () => {
  it('drops the rows it lost, except those another cohort holds', async () => {
    const { merge, sql } = await newCanvas();
    await merge(
      A,
      awards(fundedRow(1001, 1), fundedRow(1002, 2), fundedRow(1003, 4), fundedRow(1004, 8)),
    );
    await merge(B, awards(fundedRow(1003, 4)));
    const again = await merge(A, awards(fundedRow(1001, 1), fundedRow(1009, 16)));

    expect(idsOf(again)).toEqual([1001, 1003, 1009]);
    expect(again.members).toEqual(
      new Map([
        [A, [1001, 1009]],
        [B, [1003]],
      ]),
    );
    expect(await sql(amounts)).toEqual([
      { appl_id: 1001, award_amount: 1 },
      { appl_id: 1003, award_amount: 4 },
      { appl_id: 1009, award_amount: 16 },
    ]);
    expect(await sql('SELECT appl_id FROM award_year_ics ORDER BY appl_id')).toEqual([
      { appl_id: 1001 },
      { appl_id: 1003 },
      { appl_id: 1009 },
    ]);
    expect(await sql('SELECT COUNT(*) AS n FROM award_years_all')).toEqual([{ n: '3' }]);
  });
});

describe('pages from a read that the canvas has moved on from', () => {
  const first = () => awards(fundedRow(1001, 1), fundedRow(1002, 2));

  it('are ignored after another call read a changed set from the start', async () => {
    const { load, merge } = await newCanvas();
    await merge(A, first(), { matched: 4 });
    // Row 1002 is gone from the set that the other call read.
    await merge(A, awards(fundedRow(1001, 1), fundedRow(1003, 4), fundedRow(1004, 8)));
    const held = await load();

    const late = await merge(A, awards(fundedRow(1003, 400), fundedRow(1005, 500)), {
      matched: 4,
      resumedFrom: { lastApplId: 1002, rowsRead: 2 },
    });
    expect(late).toEqual(held);
    expect(await load()).toEqual(held);
  });

  it('are ignored when the total they were read under is not the one on the canvas', async () => {
    const { load, merge } = await newCanvas();
    await merge(A, first(), { matched: 3 });
    const held = await load();
    const late = await merge(A, awards(fundedRow(1003, 4), fundedRow(1004, 8)), {
      matched: 4,
      resumedFrom: { lastApplId: 1002, rowsRead: 2 },
    });
    expect(late).toEqual(held);
    expect(late.cohorts.get(A)).toMatchObject({ complete: false, matched_rows: 3, read_rows: 2 });
  });

  it('do not cut back a cohort that another call has taken further', async () => {
    const { merge, position } = await newCanvas();
    await merge(A, [...first(), ...awards(fundedRow(1003, 4), fundedRow(1004, 8))]);
    const again = await merge(A, first(), { matched: 4 });
    expect(again.cohorts.get(A)).toMatchObject({ complete: true, read_rows: 4 });
    expect(await position(A)).toMatchObject({ complete: true, rowsRead: 4 });
  });
});

describe('the order of writes', () => {
  it('puts the record of a cohort last, and the views in once', async () => {
    const { merge } = await newCanvas();
    const writes = recordWrites();
    await merge(A, awards(fundedRow(1001, 1)));
    expect(writes).toEqual([
      'award_years_all',
      'award_year_ics_all',
      'award_years',
      'award_year_ics',
      'cohort_members',
      'cohorts',
    ]);

    writes.length = 0;
    await merge(B, awards(fundedRow(1002, 2)));
    // The first record says that B is unfinished, since its rows can be queried before its last one is in.
    expect(writes).toEqual([
      'cohorts',
      'award_years_all',
      'award_year_ics_all',
      'cohort_members',
      'cohorts',
    ]);
  });
});

describe('more rows than one query returns', () => {
  it('are read back whole, with an award whose two funders lie on either side of the page edge', async () => {
    // Rows of funders are read 10,000 at a time: 9,999 awards with one each, and then one with two.
    const template = award(fundedRow(1, 100));
    const edge = {
      ...template,
      appl_id: 10_000,
      funders: [
        { ic: 'NCI', ic_code: 'CA', amount: 60 },
        { ic: 'NHLBI', ic_code: 'HL', amount: 40 },
      ],
    };
    const rows = Array.from({ length: 10_050 }, (_, index) =>
      index === 9_999 ? edge : { ...template, appl_id: index + 1 },
    );
    const { load, merge, sql } = await newCanvas();
    await merge(A, rows);
    await merge(B, awards(fundedRow(20_001, 7)));

    const { members, rows: held } = await load();
    expect(held.size).toBe(10_051);
    expect(held.get(10_000)).toEqual(edge);
    expect([...held.values()].filter(({ funders }) => funders.length !== 1)).toEqual([edge]);
    expect(members.get(A)).toEqual(Array.from({ length: 10_050 }, (_, index) => index + 1));
    // $100 for each of 10,050 awards, and $7 for the other cohort.
    expect(await sql('SELECT SUM(amount) AS dollars, COUNT(*) AS n FROM award_year_ics')).toEqual([
      { dollars: 1_005_007, n: '10052' },
    ]);
  });
});
