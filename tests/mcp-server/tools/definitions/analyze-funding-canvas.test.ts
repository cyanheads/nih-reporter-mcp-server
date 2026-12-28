/**
 * @fileoverview An analysis and the canvas it needs or can do without: none there, none to be had, one that is
 * unknown, expired, or somebody else's, and one that goes while the call is under way.
 * @module tests/mcp-server/tools/definitions/analyze-funding-canvas.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { getCanvas, setCanvas } from '@/services/canvas-accessor.js';
import { getFundingStore } from '@/services/funding/funding-store.js';
import { fundedRow, fundedRows, subprojectRow } from '../../../fixtures/funded-rows.js';
import { organization, person } from '../../../fixtures/lookup-rows.js';
import {
  liveCanvases,
  skip,
  spendCall,
  startCanvas,
  stopClock,
  useCanvas,
} from '../../../helpers/canvas.js';
import { pageOf, useFakeNih } from '../../../helpers/fake-nih.js';
import {
  analyze,
  buildFundingTools,
  canvasOf,
  describeCanvas,
  failureOf,
  rowsOf,
  runSql,
  servedBy,
} from '../../../helpers/funding-tools.js';
import { serve } from '../../../helpers/nih-source.js';

useCanvas();
const nih = useFakeNih({ requestIntervalMs: 0 });
const tools = buildFundingTools();

const FY2024 = { fiscal_years: [2024] };
const DAY_MS = 24 * 60 * 60 * 1000;

const NOT_FOUND = {
  code: JsonRpcErrorCode.NotFound,
  data: {
    reason: 'canvas_not_found',
    recovery: {
      hint: 'Call nihreporter_analyze_funding without canvas_id to start again; rows read in the last hour come from cache.',
    },
  },
};
const STAGE_AGAIN =
  'Run nihreporter_analyze_funding again with the same filters and fact_limit 0 to stage the rows, then use the canvas_id it returns.';

/** Stages FY2024, which is $20 over two rows. */
const stageTwoRows = async () => {
  nih.projects(servedBy({ 2024: fundedRows(1001, 2, 10) }));
  return canvasOf(await analyze({ ...FY2024, fact_limit: 0 }));
};

/** Asserts that a cohort was totalled in full and that its rows went nowhere, for this reason. */
function expectUnstaged(answer: Awaited<ReturnType<typeof analyze>>, because: RegExp): void {
  expect(answer).toMatchObject({
    cohort: { complete: true, matched_rows: 12, read_rows: 12 },
    guidance: null,
    staged: null,
    totals: { award_years: 12, total_award_amount: 120 },
  });
  expect(answer.award_years).toHaveLength(10);
  expect(answer.truncated).toBe(true);
  expect(answer.notice).toMatch(/^The rows weren't staged, because /);
  expect(answer.notice).toMatch(because);
  expect(answer.text).toContain(answer.notice);
  expect(answer.text).toContain('Nothing was staged.');
}

it('keeps flagged awards distinct from an unrestricted cohort on the same canvas', async () => {
  const flagged = fundedRow(1001, 20, { multiyear_award_flag: 'Y' });
  const sparse = fundedRow(1002, 50, { multiyear_award_flag: null, award_notice_date: null });
  nih.projects((request) =>
    pageOf(request.body.criteria.multi_year_award_flag ? [flagged] : [flagged, sparse], request),
  );
  const all = await analyze({ ...FY2024, fact_limit: 0 });
  const canvas_id = canvasOf(all);
  const filtered = await analyze({ ...FY2024, canvas_id, multiyear_only: true });
  expect(filtered.cohort.filters).toContainEqual({ filter: 'multiyear_only', values: ['true'] });
  expect(filtered.text).toContain('multiyear_only: true');
  expect(filtered.cohort.cohort_id).not.toBe(all.cohort.cohort_id);
  expect(filtered.totals).toMatchObject({ total_award_amount: 20, multiyear_award_years: 1 });
  const again = await analyze({ ...FY2024, canvas_id, multiyear_only: false });
  expect(again.cohort).toEqual(all.cohort);
  expect(again.totals).toMatchObject({ total_award_amount: 70, multiyear_unknown_award_years: 1 });
  expect(nih.requests).toHaveLength(2);
  expect(await rowsOf(canvas_id, 'SELECT COUNT(*) AS n FROM cohorts')).toEqual([{ n: '2' }]);
  const sql = 'SELECT award_notice_date, date_added FROM award_years ORDER BY appl_id';
  expect(await rowsOf(canvas_id, sql)).toEqual([
    { award_notice_date: '2024-02-14', date_added: '2024-02-17' },
    { award_notice_date: null, date_added: '2024-02-17' },
  ]);
});

describe('where no canvas came up', () => {
  it('a cohort is totalled all the same', async () => {
    setCanvas(undefined);
    nih.projects(fundedRows(1001, 12, 10));
    expectUnstaged(await analyze(FY2024), /can't run a canvas/);
  });

  it('a canvas_id is not found, before NIH is asked for anything', async () => {
    setCanvas(undefined);
    expect(await failureOf(tools.analyze, { ...FY2024, canvas_id: 'AAAAAAAAAA' })).toMatchObject(
      NOT_FOUND,
    );
    expect(nih.requests).toHaveLength(0);
  });
});

describe('where every canvas is taken', () => {
  /** Leaves the one canvas this server can hold with FY2024 on it. */
  const takeTheOnlyCanvas = () => {
    startCanvas({ maxCanvasesPerTenant: 1 });
    return stageTwoRows();
  };

  it('a cohort that fits in one call is totalled all the same', async () => {
    await takeTheOnlyCanvas();
    nih.projects(fundedRows(2001, 12, 10));
    expectUnstaged(await analyze({ fiscal_years: [2023] }), /as many live canvases as it can hold/);
  });

  it('the canvas that is there takes another cohort', async () => {
    const canvas_id = await takeTheOnlyCanvas();
    nih.projects(fundedRows(2001, 3, 10));
    const answer = await analyze({ canvas_id, fiscal_years: [2023] });
    expect(answer.staged).toMatchObject({ canvas_id, rows: 5 });
  });

  it('a read cut short ends in what cut it short, with nowhere to keep its page', async () => {
    await takeTheOnlyCanvas();
    stopClock();
    nih.projects((request) => {
      spendCall();
      return pageOf(fundedRows(2001, 600, 10), request);
    });
    const error = await failureOf(tools.analyze, { fiscal_years: [2023] });
    expect(error.data.reason).toBe('deadline_exceeded');
  });
});

describe('a canvas that cannot be used', () => {
  it('is reported before NIH is asked for anything when the id is unknown', async () => {
    const error = await failureOf(tools.analyze, { ...FY2024, canvas_id: 'AAAAAAAAAA' });
    expect(error).toMatchObject(NOT_FOUND);
    expect(error.text).toContain(NOT_FOUND.data.recovery.hint);
    expect(nih.requests).toHaveLength(0);
  });

  it.each(['df_abc123', 'too short', 'AAAAAAAAAAA', "a'; DROP --"])(
    'is refused as an argument when the id is %j',
    async (canvas_id) => {
      const error = await failureOf(tools.analyze, { ...FY2024, canvas_id });
      expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(nih.requests).toHaveLength(0);
    },
  );

  it('is not found a day after its last use, by any of the tools', async () => {
    stopClock();
    startCanvas();
    const canvas_id = await stageTwoRows();
    const sent = nih.requests.length;
    skip(DAY_MS - 1);
    expect(await rowsOf(canvas_id, 'SELECT COUNT(*) AS n FROM award_years')).toEqual([{ n: '2' }]);

    // That query gave it another day.
    skip(DAY_MS - 1);
    expect((await describeCanvas(canvas_id)).cohorts).toHaveLength(1);
    skip(DAY_MS);
    expect(await failureOf(tools.analyze, { ...FY2024, canvas_id })).toMatchObject(NOT_FOUND);
    for (const failure of [
      failureOf(tools.describe, { canvas_id }),
      failureOf(tools.query, { canvas_id, sql: 'SELECT 1 AS one' }),
    ]) {
      expect(await failure).toMatchObject({
        code: JsonRpcErrorCode.NotFound,
        data: { reason: 'canvas_not_found', recovery: { hint: STAGE_AGAIN } },
      });
    }
    expect(nih.requests).toHaveLength(sent);
  });

  it("is not found when it is another tenant's, and stays as it was", async () => {
    const canvas_id = await stageTwoRows();
    const other = { tenantId: 'another-tenant' };
    expect(
      await failureOf(tools.analyze, { canvas_id, fiscal_years: [2023] }, other),
    ).toMatchObject(NOT_FOUND);
    expect((await failureOf(tools.describe, { canvas_id }, other)).data.reason).toBe(
      'canvas_not_found',
    );
    expect(
      (await failureOf(tools.query, { canvas_id, sql: 'SELECT 1 AS one' }, other)).data.reason,
    ).toBe('canvas_not_found');
    expect((await describeCanvas(canvas_id)).cohorts).toHaveLength(1);
  });
});

describe('a canvas that goes while a call is under way', () => {
  /** Serves `rows`, and does away with the canvas as NIH is asked for them. */
  const loseCanvas = (canvas_id: string, rows: ReturnType<typeof fundedRows>, last = 0) => {
    const service = getCanvas();
    nih.projects((request) => {
      if (request.body.offset >= last) void service?.drop(canvas_id, createMockContext());
      return pageOf(rows, request);
    });
  };

  it('costs a cohort that was read whole nothing but its staging', async () => {
    const canvas_id = await stageTwoRows();
    loseCanvas(canvas_id, fundedRows(2001, 12, 10));
    expectUnstaged(
      await analyze({ canvas_id, fiscal_years: [2023] }),
      /the canvas expired during this call/,
    );
    expect(liveCanvases()).toBe(0);
  });

  it('ends a cohort that needed the rows already on it', async () => {
    stopClock();
    nih.projects((request) => {
      spendCall();
      return pageOf(fundedRows(1001, 600, 10), request);
    });
    const canvas_id = canvasOf(await analyze(FY2024));
    loseCanvas(canvas_id, fundedRows(1001, 600, 10));
    expect(await failureOf(tools.analyze, { ...FY2024, canvas_id })).toMatchObject(NOT_FOUND);
  });

  it('ends a cohort that is still unfinished', async () => {
    const canvas_id = await stageTwoRows();
    stopClock();
    const rows = fundedRows(2001, 1200, 10);
    const service = getCanvas();
    nih.projects((request) => {
      if (request.body.offset === 500) {
        void service?.drop(canvas_id, createMockContext());
        spendCall();
      }
      return pageOf(rows, request);
    });
    expect(await failureOf(tools.analyze, { canvas_id, fiscal_years: [2023] })).toMatchObject(
      NOT_FOUND,
    );
  });

  it('costs a cohort nothing but its staging when it goes before the first page is asked for', async () => {
    const canvas_id = await stageTwoRows();
    const service = getCanvas();
    const rows = fundedRows(2001, 12, 10);
    nih.projects((request) => {
      // The first request checks the study section, which no table lists.
      if (request.body.limit < 500) void service?.drop(canvas_id, createMockContext());
      return pageOf(rows, request);
    });
    expectUnstaged(
      await analyze({ canvas_id, study_sections: ['QQQQ'] }),
      /the canvas expired during this call/,
    );
  });

  it('ends a cohort whose read is cut short after it went', async () => {
    const canvas_id = await stageTwoRows();
    stopClock();
    const service = getCanvas();
    const rows = fundedRows(2001, 1200, 10);
    nih.projects((request) => {
      if (request.body.limit < 500) void service?.drop(canvas_id, createMockContext());
      else spendCall();
      return pageOf(rows, request);
    });
    expect(await failureOf(tools.analyze, { canvas_id, study_sections: ['QQQQ'] })).toMatchObject(
      NOT_FOUND,
    );
  });

  it('costs a complete cohort nothing but its staging when it goes while its rows are read back', async () => {
    const canvas_id = await stageTwoRows();
    const service = getCanvas();
    const store = getFundingStore();
    const load = store?.load.bind(store);
    if (!store || !load) throw new Error('This test needs a canvas.');
    vi.spyOn(store, 'load').mockImplementationOnce((canvas, call) => {
      void service?.drop(canvas_id, createMockContext());
      return load(canvas, call);
    });
    const answer = await analyze({ ...FY2024, canvas_id });
    expect(answer).toMatchObject({
      cohort: { complete: true, read_rows: 2 },
      staged: null,
      totals: { award_years: 2 },
    });
    expect(answer.notice).toMatch(/the canvas expired during this call/);
  });
});

describe('a canvas of its own', () => {
  it('comes with each call that names none', async () => {
    nih.projects([fundedRow(1001, 10)]);
    const [one, other] = await Promise.all([
      analyze({ ...FY2024, fact_limit: 0 }),
      analyze({ ...FY2024, fact_limit: 0 }),
    ]);
    expect(canvasOf(one)).not.toBe(canvasOf(other));
    expect((await runSql(canvasOf(one), 'SELECT COUNT(*) AS n FROM cohorts')).rows).toEqual([
      { n: '1' },
    ]);
  });

  it('is given up when the call fails after starting one', async () => {
    nih.projects((request) =>
      request.body.offset === 0
        ? pageOf(fundedRows(1001, 5001, 10), request)
        : { status: 400, body: { message: 'Not a valid request.' } },
    );
    const error = await failureOf(tools.analyze, FY2024);
    expect(error.data.reason).toBe('upstream_rejected');
    expect(liveCanvases()).toBe(0);
  });
});

describe('a cohort of investigators', () => {
  const named = (id: number) => ({
    principal_investigators: [person('Wren', 'Tolliver', id)],
  });
  /** What a canvas can still say of a cohort that names nobody once it is staged. */
  const NOTICE =
    '"WESTERMOOR" matches 2 organizations: WESTERMOOR COLLEGE (599 award-years) and WESTERMOOR UNIVERSITY (1). To keep only some of them, send their full names in org_names with org_match "exact". 1 award-year carries no published amount and is not in the total. Subprojects that name these investigators are not counted (1 award-year), as in nihreporter_get_pi_portfolio. To list them, call nihreporter_search_projects with the same filters and include_subprojects true.';
  const GROUP = { org_names: ['WESTERMOOR'], pi_profile_ids: [701, 799] };
  const parents = [
    fundedRow(1001, null, {
      ...named(701),
      organization: organization('WESTERMOOR UNIVERSITY', '1'),
    }),
    ...fundedRows(1002, 599, 10, {
      ...named(701),
      organization: organization('WESTERMOOR COLLEGE', '2'),
    }),
  ];
  const rows = [
    ...parents,
    subprojectRow(3001, 5, {
      ...named(701),
      organization: organization('WESTERMOOR COLLEGE', '2'),
    }),
  ];
  const NOT_NAMED = 'No award in this set names profile id 799.';
  const UNNAMED_799 = [{ filter: 'pi_profile_ids', value: '799' }];
  const asked = () =>
    nih.requests.map(({ body }) => (body.criteria.sub_project_only ? 'count' : body.offset));

  /** Leaves the cohort on a canvas with 500 of its 600 awards read. */
  const readOnePage = async () => {
    stopClock();
    nih.projects((request) => {
      spendCall();
      return pageOf(parents, request);
    });
    const answer = await analyze(GROUP);
    expect(answer.cohort).toMatchObject({ complete: false, read_rows: 500 });
    expect(answer.unmatched_values).toBeNull();
    expect(answer.notice).not.toMatch(/profile id|organizations|Subprojects/);
    return canvasOf(answer);
  };

  it('has its ids checked by the call that reads it, and not when it comes from the canvas', async () => {
    serve(nih, { projects: rows });
    const read = await analyze(GROUP);
    expect(read.unmatched_values).toEqual(UNNAMED_799);
    expect(read.notice).toMatch(new RegExp(`^${NOT_NAMED} .*2 organizations: `));

    const again = await analyze({ ...GROUP, canvas_id: canvasOf(read) });
    expect(again.totals).toEqual(read.totals);
    expect(again.unmatched_values).toBeNull();
    expect(again.text).toContain('**Values found on no award in the set:** not checked');
    expect(again.notice).toBe(NOTICE);
    // The count of a minute ago is in the cache.
    expect(asked()).toEqual([0, 500, 'count']);
  });

  it('has them checked by no call when it took two, and the rest is said all the same', async () => {
    const canvas_id = await readOnePage();
    serve(nih, { projects: rows });
    const answer = await analyze({ ...GROUP, canvas_id });
    expect(answer.cohort).toMatchObject({ complete: true, read_rows: 600 });
    expect(answer.unmatched_values).toBeNull();
    expect(answer.notice).toBe(NOTICE);
    // Nothing was counted before the cohort was complete.
    expect(asked()).toEqual([0, 499, 'count']);
  });

  it('has them checked again by a call that starts over', async () => {
    const canvas_id = await readOnePage();
    // NIH has added an award since, so what was staged no longer fits.
    serve(nih, { projects: [...parents, fundedRow(9001, 7, { ...parents[1], appl_id: 9001 })] });
    const again = await analyze({ ...GROUP, canvas_id });
    expect(again.cohort).toMatchObject({ complete: true, matched_rows: 601 });
    expect(again.unmatched_values).toEqual(UNNAMED_799);
    expect(again.notice).toMatch(
      /^NIH changed this set .* No award in this set names profile id 799\./,
    );
  });

  it('adds up with another cohort on its canvas, an award in both counted once', async () => {
    serve(nih, {
      projects: [
        fundedRow(1001, 100, { ...named(701), fiscal_year: 2024 }),
        fundedRow(1002, 250, { ...named(701), fiscal_year: 2023 }),
        fundedRow(1003, 400, { ...named(702), fiscal_year: 2024 }),
      ],
    });
    const canvas_id = canvasOf(await analyze({ fact_limit: 0, pi_profile_ids: [701] }));
    const other = await analyze({ ...FY2024, canvas_id });
    expect(other.totals).toMatchObject({ award_years: 2, total_award_amount: 500 });
    expect(other.unmatched_values).toEqual([]);
    expect(other.staged?.combined_totals).toMatchObject({
      award_years: 3,
      total_award_amount: 750,
    });
    expect(
      await rowsOf(canvas_id, "SELECT filters FROM cohorts WHERE filters LIKE '%701%'"),
    ).toHaveLength(1);
    const columns = (await describeCanvas(canvas_id)).tables.flatMap((table) =>
      table.columns.map(({ name }) => name),
    );
    expect(columns.filter((name) => /investigator|profile|\bpi_/.test(name))).toEqual([]);
  });
});
