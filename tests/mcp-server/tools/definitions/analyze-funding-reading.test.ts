/**
 * @fileoverview How an analysis reads a cohort: what it asks NIH for, where a call stops, how the next one
 * carries on, and what happens when the set has changed in between.
 * @module tests/mcp-server/tools/definitions/analyze-funding-reading.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { beforeEach, describe, expect, it } from 'vitest';
import { getReporterService, initReporterService } from '@/services/reporter/reporter-service.js';
import { fundedRow, fundedRows, paidBy } from '../../../fixtures/funded-rows.js';
import type { SourceProject } from '../../../fixtures/source-rows.js';
import { openCall } from '../../../helpers/calls.js';
import { liveCanvases, spendCall, stopClock, useCanvas } from '../../../helpers/canvas.js';
import { type NihRequest, pageOf, useFakeNih } from '../../../helpers/fake-nih.js';
import {
  analyze,
  buildFundingTools,
  canvasOf,
  failureOf,
  rowsOf,
  servedBy,
} from '../../../helpers/funding-tools.js';

useCanvas();
const nih = useFakeNih({ requestIntervalMs: 0 });
const { analyze: tool } = buildFundingTools();

const FY2024 = { fiscal_years: [2024] };

/** What the tool adds to filters that can't match a subproject alone. */
const PARENTS_ONLY = { filter: 'include_subprojects', values: ['false'] };

const offsets = () => nih.requests.map(({ body }) => body.offset);
const criteria = () => nih.requests.map(({ body }) => body.criteria);

/** Serves `rows`, and uses up the call's time with the page that starts at `lastOffset`. */
const stopAfter = (rows: readonly SourceProject[], lastOffset: number) =>
  nih.projects((request) => {
    if (request.body.offset === lastOffset) spendCall();
    return pageOf(rows, request);
  });

describe('what is asked of NIH', () => {
  it('includes the whole entry day and echoes calendar dates without a time', async () => {
    nih.projects([fundedRow(1001, 100)]);
    const answer = await analyze({
      date_filters: [{ field: 'date_added', from: '2024-02-17', to: '2024-02-17' }],
    });
    expect(criteria()).toEqual([
      {
        date_added: { from_date: '2024-02-17', to_date: '2024-02-17T23:59:59.999' },
        exclude_subprojects: true,
      },
    ]);
    const range = 'date_added from 2024-02-17 to 2024-02-17';
    expect(answer.cohort.filters).toEqual([
      { filter: 'date_filters', values: [range] },
      PARENTS_ONLY,
    ]);
    expect(answer.award_years[0]).toMatchObject({
      award_notice_date: '2024-02-14',
      date_added: '2024-02-17',
    });
    expect(answer.text).toContain(range);
    expect(answer.text).toContain('2024-02-14');
    expect(answer.text).not.toContain('T23:59');
  });

  it('sends the filters, the fields it totals, and the order it pages in', async () => {
    nih.projects(fundedRows(1001, 2, 100));
    await analyze({ agencies: ['NCI'], ...FY2024 });

    expect(nih.requests).toHaveLength(1);
    const { include_fields, ...body } = nih.requests[0]?.body ?? {};
    expect(body).toEqual({
      criteria: { agencies: ['NCI'], exclude_subprojects: true, fiscal_years: [2024] },
      limit: 500,
      offset: 0,
      sort_field: 'appl_id',
      sort_order: 'asc',
    });
    expect(include_fields?.toSorted()).toEqual([
      'ActivityCode',
      'AgencyCode',
      'AgencyIcAdmin',
      'AgencyIcFundings',
      'ApplId',
      'AwardAmount',
      'AwardNoticeDate',
      'AwardType',
      'BudgetEnd',
      'BudgetStart',
      'CongDist',
      'CoreProjectNum',
      'DateAdded',
      'DirectCostAmt',
      'FiscalYear',
      'FullStudySection',
      'FundingMechanism',
      'IndirectCostAmt',
      'IsActive',
      'MultiyearAwardFlag',
      'OpportunityNumber',
      'Organization',
      'OrganizationType',
      'ProjectEndDate',
      'ProjectNum',
      'ProjectStartDate',
      'ProjectTitle',
      'SubprojectId',
    ]);
  });

  it('reads subprojects too when text is searched for', async () => {
    nih.projects(fundedRows(1001, 2, 100));
    await analyze({ text: 'tidal rhythms', ...FY2024 });
    expect(criteria()).toEqual([
      {
        advanced_text_search: {
          operator: 'and',
          search_field: 'projecttitle,abstracttext,terms',
          search_text: 'tidal rhythms',
        },
        fiscal_years: [2024],
      },
    ]);
  });

  it('reads subprojects too when a spending category is named', async () => {
    nih.projects(fundedRows(1001, 2, 100));
    await analyze({ spending_categories: ['132'], ...FY2024 });
    expect(criteria()).toEqual([
      { fiscal_years: [2024], spending_categories: { match_all: false, values: [132] } },
    ]);
  });

  it.each([
    { name: 'blank text', input: { text: '  ' } },
    { name: 'an empty list of categories', input: { spending_categories: [] } },
  ])('reads parents only for $name', async ({ input }) => {
    nih.projects(fundedRows(1001, 2, 100));
    await analyze({ ...input, ...FY2024 });
    expect(criteria()).toEqual([{ exclude_subprojects: true, fiscal_years: [2024] }]);
  });
});

describe('the id of a cohort', () => {
  it('is the start of the SHA-256 of its criteria', async () => {
    nih.projects(fundedRows(1001, 2, 100));
    const { cohort } = await analyze({ agencies: ['NCI'], ...FY2024 });
    // printf '%s' '{"agencies":["NCI"],"exclude_subprojects":true,"fiscal_years":[2024]}' | shasum -a 256
    expect(cohort.cohort_id).toBe('ccb68b5f3071');
  });

  it('stays the same whatever is asked about the cohort, and in whatever order', async () => {
    nih.projects(fundedRows(1001, 2, 100));
    const asked = await Promise.all([
      analyze({ agencies: ['NCI', 'NIA'], fiscal_years: [2023, 2024] }),
      analyze({
        agencies: ['nia', 'NCI', 'NCI'],
        fact_limit: 1,
        fiscal_years: [2024, 2023],
        group_by: ['organization'],
        group_limit: 3,
      }),
    ]);
    expect(new Set(asked.map(({ cohort }) => cohort.cohort_id)).size).toBe(1);
  });

  it('differs between filters', async () => {
    nih.projects(fundedRows(1001, 2, 100));
    const asked = await Promise.all([
      analyze(FY2024),
      analyze({ fiscal_years: [2023] }),
      analyze({ agencies: ['NCI'], ...FY2024 }),
      analyze({ agencies: ['NCI'], agency_role: 'funding', ...FY2024 }),
    ]);
    expect(new Set(asked.map(({ cohort }) => cohort.cohort_id)).size).toBe(4);
  });
});

describe('a cohort that fits in one call', () => {
  it('of one page is totalled at once', async () => {
    nih.projects([fundedRow(1001, 100), fundedRow(1002, 250), fundedRow(1003, 700)]);
    const answer = await analyze(FY2024);
    expect(answer).toMatchObject({
      cohort: {
        complete: true,
        filters: [{ filter: 'fiscal_years', values: ['2024'] }, PARENTS_ONLY],
        matched_rows: 3,
        read_rows: 3,
      },
      guidance: null,
      staged: null,
      totals: { award_years: 3, median_award_amount: 250, total_award_amount: 1050 },
      truncated: false,
    });
    expect(offsets()).toEqual([0]);
  });

  it('takes 9,743 rows, in twenty pages', async () => {
    nih.projects(fundedRows(1001, 9743, 100));
    const answer = await analyze(FY2024);
    expect(answer.cohort).toMatchObject({ complete: true, matched_rows: 9743, read_rows: 9743 });
    expect(answer.totals).toMatchObject({ award_years: 9743, total_award_amount: 974_300 });
    expect(answer.guidance).toBeNull();
    expect(offsets()).toEqual(Array.from({ length: 20 }, (_, page) => page * 500));
  });
});

describe('9,743 rows, of which one call has time for 5,000', () => {
  /** $974,300 in all: every row carries $100, and the last one of the first call has two funders. */
  const rows = fundedRows(1001, 9743, 100).with(
    4999,
    fundedRow(6000, 100, { agency_ic_fundings: [paidBy('NCI', 60), paidBy('NHLBI', 40)] }),
  );

  it('are totalled only by the second, and a repeat of it asks NIH for nothing', async () => {
    stopClock();
    stopAfter(rows, 4500);
    const first = await analyze({ ...FY2024, group_by: ['fiscal_year', 'funding_ic'] });
    const canvas_id = canvasOf(first);

    expect(first).toMatchObject({
      award_years: [],
      breakdowns: [],
      cohort: { complete: false, matched_rows: 9743, read_rows: 5000 },
      guidance: `Read 5000 of 9743 rows. Call nihreporter_analyze_funding again with the same filters and canvas_id ${canvas_id}. Totals appear once every row is read.`,
      staged: { combined_breakdowns: [], combined_totals: null, rows: 5000 },
      totals: null,
      truncated: false,
    });
    expect(first.text).toContain(first.guidance?.replace(canvas_id, `\`${canvas_id}\``));
    expect(first.text).toContain('None until every row has been read.');
    expect(offsets()).toEqual([0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500]);

    const second = await analyze({
      ...FY2024,
      canvas_id,
      group_by: ['fiscal_year', 'funding_ic'],
    });
    expect(second).toMatchObject({
      cohort: { complete: true, matched_rows: 9743, read_rows: 9743 },
      guidance: null,
      staged: { canvas_id, rows: 9743 },
      totals: { award_years: 9743, median_award_amount: 100, total_award_amount: 974_300 },
    });
    expect(
      second.breakdowns.map(({ groups }) => groups.map((g) => [g.key, g.total_award_amount])),
    ).toEqual([
      [['2024', 974_300]],
      [
        ['NCI', 974_260],
        ['NHLBI', 40],
      ],
    ]);
    // The last row staged is asked for again, which proves that the set hasn't moved.
    expect(offsets().slice(10)).toEqual([
      4999, 5499, 5999, 6499, 6999, 7499, 7999, 8499, 8999, 9499,
    ]);

    // Without its cache the service would have to ask NIH, and this test would see it.
    initReporterService({ requestIntervalMs: 0 });
    const repeat = await analyze({
      ...FY2024,
      canvas_id,
      group_by: ['fiscal_year', 'funding_ic'],
    });
    expect(nih.requests).toHaveLength(20);
    expect(repeat.totals).toEqual(second.totals);
    expect(repeat.breakdowns).toEqual(second.breakdowns);
    expect(repeat.award_years).toEqual(second.award_years);
  });
});

describe('a read that stops after its first page', () => {
  const rows = fundedRows(1001, 1200, 100);

  /** Each leaves the first page in the cache, or serves it, and then keeps the second from arriving. */
  const STOPS = [
    {
      name: 'the deadline',
      reason: 'deadline_exceeded',
      says: /ran out of time/,
      arrange: () => stopAfter(rows, 0),
    },
    {
      name: 'a refusal',
      reason: 'upstream_refused',
      says: /refusing requests.*Wait 60 seconds before the next call\./,
      arrange: () =>
        nih.projects((request) =>
          request.body.offset === 0 ? pageOf(rows, request) : { status: 403 },
        ),
    },
    {
      name: 'a full queue',
      reason: 'queue_full',
      says: /queue for NIH RePORTER is full/,
      arrange: async () => {
        nih.next(pageOf(rows, { body: FIRST_PAGE, url: '/projects/search' } as NihRequest));
        nih.next({ status: 400, body: { message: 'Not a valid request.' } });
        await failureOf(tool, FY2024);
        fillQueue();
      },
    },
  ];
  const FIRST_PAGE = {
    criteria: {},
    limit: 500,
    offset: 0,
    sort_field: 'appl_id',
    sort_order: 'asc',
  };

  /** Four requests that never end and thirty behind them, which is all the queue holds. */
  function fillQueue(): void {
    nih.projects(() => ({ delayMs: Number.POSITIVE_INFINITY }));
    for (let year = 1985; year < 1985 + 34; year++) {
      getReporterService()
        .searchProjects({ criteria: { fiscal_years: [year] }, fields: [], limit: 1 }, openCall())
        .catch(() => {
          // Ended with the service.
        });
    }
  }

  beforeEach(() => {
    stopClock();
  });

  it.each(STOPS)('keeps its page past $name, and the next call goes on', async (stop) => {
    await stop.arrange();
    const first = await analyze(FY2024);
    const canvas_id = canvasOf(first);
    expect(first).toMatchObject({
      breakdowns: [],
      cohort: { complete: false, matched_rows: 1200, read_rows: 500 },
      staged: { rows: 500 },
      totals: null,
    });
    expect(first.guidance).toMatch(/^Read 500 of 1200 rows\./);
    expect(first.notice).toMatch(/^The read stopped after 500 rows: /);
    expect(first.notice).toMatch(stop.says);
    expect(first.text).toContain(first.notice);

    // A minute later the queue has drained and NIH takes requests again.
    initReporterService({ requestIntervalMs: 0 });
    nih.projects(rows);
    const sent = nih.requests.length;
    const second = await analyze({ ...FY2024, canvas_id });
    expect(second).toMatchObject({
      cohort: { complete: true, read_rows: 1200 },
      guidance: null,
      totals: { award_years: 1200, total_award_amount: 120_000 },
    });
    expect(second.notice).toBeUndefined();
    expect(offsets().slice(sent)).toEqual([499, 999]);
  });

  it.each(STOPS)(
    'fails without a canvas to hold its page, by the reason of $name',
    async (stop) => {
      await stop.arrange();
      const off = buildFundingTools({ canvasEnabled: false });
      const error = await failureOf(off.analyze, FY2024);
      expect(error.data.reason).toBe(stop.reason);
    },
  );

  it('fails on what a repeat of the call cannot fix, and leaves no canvas behind', async () => {
    nih.projects((request) =>
      request.body.offset === 0
        ? pageOf(rows, request)
        : { status: 400, body: { message: 'Not a valid request.' } },
    );
    expect(await failureOf(tool, FY2024)).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'upstream_rejected' },
    });
    expect(liveCanvases()).toBe(0);
  });

  it('gives a call that resumes its rows back when the first page fails', async () => {
    stopAfter(rows, 500);
    const canvas_id = canvasOf(await analyze(FY2024));
    initReporterService({ requestIntervalMs: 0 });
    nih.projects(() => ({ status: 403 }));
    expect((await failureOf(tool, { ...FY2024, canvas_id })).data.reason).toBe('upstream_refused');

    initReporterService({ requestIntervalMs: 0 });
    nih.projects(rows);
    const sent = nih.requests.length;
    const resumed = await analyze({ ...FY2024, canvas_id });
    expect(resumed.totals).toMatchObject({ award_years: 1200, total_award_amount: 120_000 });
    expect(offsets().slice(sent)).toEqual([999]);
  });
});

describe('a failure on the first page', () => {
  it('of a refusal ends the call, with how long to wait, and starts no canvas', async () => {
    stopClock();
    nih.projects(() => ({ status: 403 }));
    const error = await failureOf(tool, { ...FY2024, fact_limit: 0 });
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: {
        reason: 'upstream_refused',
        recovery: {
          hint: 'NIH is refusing requests from this server for now. Wait the retryAfter seconds, then repeat the call once. nihreporter_list_reference still answers.',
        },
        retryAfter: 60,
      },
    });
    expect(error.text).toContain(error.data.recovery?.hint);
    expect(liveCanvases()).toBe(0);
  });

  it('of the deadline ends the call', async () => {
    stopClock();
    // The check of an unlisted study section takes the time that the first page would have needed.
    nih.projects((request) => {
      spendCall();
      return pageOf(fundedRows(1001, 1, 100), request);
    });
    const error = await failureOf(tool, { study_sections: ['QQQQ'], ...FY2024 });
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'deadline_exceeded' },
    });
    expect(nih.requests).toHaveLength(1);
    expect(liveCanvases()).toBe(0);
  });
});

describe('a set that NIH changed between two calls', () => {
  const before = fundedRows(1001, 1200, 100);
  /** The restart starts over at row 0, past the cache, after one more look at the page that didn't fit. */
  const RESTARTED = [999, 999, 0, 500, 1000];

  /** Stages the first 1,000 rows, then has NIH serve `after`. */
  async function stageThenChange(after: readonly SourceProject[]): Promise<string> {
    stopClock();
    stopAfter(before, 500);
    const first = await analyze(FY2024);
    expect(first.cohort).toMatchObject({ complete: false, read_rows: 1000 });
    nih.projects(after);
    return canvasOf(first);
  }

  it.each([
    {
      name: 'by its total',
      after: [...before, fundedRow(9001, 7)],
      awardYears: 1201,
      dollars: 120_007,
      sent: RESTARTED,
    },
    {
      name: 'by the last row staged, with the same total',
      // Row 1,000 went, and another came in behind the rest.
      after: [...before.toSpliced(999, 1), fundedRow(9001, 7)],
      awardYears: 1200,
      dollars: 119_907,
      sent: RESTARTED,
    },
    {
      name: 'by shrinking to less than what was staged',
      after: before.slice(0, 700),
      awardYears: 700,
      dollars: 70_000,
      sent: [999, 999, 0, 500],
    },
  ])('$name is read again past the cache', async ({ after, awardYears, dollars, sent }) => {
    const canvas_id = await stageThenChange(after);
    const already = nih.requests.length;
    const again = await analyze({ ...FY2024, canvas_id });
    expect(again).toMatchObject({
      cohort: { complete: true, matched_rows: awardYears, read_rows: awardYears },
      staged: { canvas_id, rows: awardYears },
      totals: { award_years: awardYears, total_award_amount: dollars },
    });
    expect(again.notice).toMatch(/NIH changed this set of awards.*read again from the start/);
    expect(again.text).toContain(again.notice);
    // Both of the pages staged before are in the cache, and are asked for all the same.
    expect(offsets().slice(already)).toEqual(sent);
    expect(await rowsOf(canvas_id, 'SELECT COUNT(*) AS n FROM cohort_members')).toEqual([
      { n: String(awardYears) },
    ]);
  });

  it('is not reported as changed when it was not', async () => {
    const canvas_id = await stageThenChange(before);
    const again = await analyze({ ...FY2024, canvas_id });
    expect(again.totals).toMatchObject({ award_years: 1200 });
    expect(again.notice).toBeUndefined();
  });
});

describe('cohorts beside each other', () => {
  it('are read one by one onto the canvas that is given', async () => {
    nih.projects(servedBy({ 2023: fundedRows(2001, 3, 10), 2024: fundedRows(1001, 2, 100) }));
    const canvas_id = canvasOf(await analyze({ ...FY2024, fact_limit: 0 }));
    const second = await analyze({ canvas_id, fiscal_years: [2023] });
    expect(second.cohort).toMatchObject({ complete: true, matched_rows: 3 });
    expect(second.totals).toMatchObject({ award_years: 3, total_award_amount: 30 });
    expect(second.staged?.cohorts.map(({ filters, read_rows }) => [filters, read_rows])).toEqual([
      [[{ filter: 'fiscal_years', values: ['2024'] }, PARENTS_ONLY], 2],
      [[{ filter: 'fiscal_years', values: ['2023'] }, PARENTS_ONLY], 3],
    ]);
  });
});
