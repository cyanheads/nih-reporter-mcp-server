/**
 * @fileoverview What an analysis answers with once a cohort is read: dollars worked out by hand, what is cut and
 * what is staged, the union of several cohorts, and the same values in the text as in the structure.
 * @module tests/mcp-server/tools/definitions/analyze-funding-answer.test
 */

import { describe, expect, it } from 'vitest';
import {
  centerRow,
  fundedRow,
  fundedRows,
  paidBy,
  subprojectRow,
} from '../../../fixtures/funded-rows.js';
import { projectRow, type SourceProject } from '../../../fixtures/source-rows.js';
import {
  liveCanvases,
  spendCall,
  startCanvas,
  stopClock,
  useCanvas,
} from '../../../helpers/canvas.js';
import { pageOf, useFakeNih } from '../../../helpers/fake-nih.js';
import {
  type Analysis,
  analyze,
  canvasOf,
  rowsOf,
  servedBy,
} from '../../../helpers/funding-tools.js';
import { leavesOf } from '../../../helpers/leaves.js';

useCanvas();
const nih = useFakeNih({ requestIntervalMs: 0 });

const FY2024 = { fiscal_years: [2024] };

/** A breakdown as `key: dollars`, in the order it was given. */
const dollarsBy = ({ breakdowns }: Pick<Analysis, 'breakdowns'>, index = 0) =>
  breakdowns[index]?.groups.map(({ key, total_award_amount }) => [key, total_award_amount]);

describe('the subproject rule', () => {
  it('leaves subprojects out when their parent award is in the cohort', async () => {
    // $900 is the center's whole amount. The two subprojects are $300 and $500 of it.
    nih.projects([
      centerRow(2001, 900),
      subprojectRow(2002, 300),
      subprojectRow(2003, 500),
      fundedRow(3001, 50),
    ]);
    const answer = await analyze({ text: 'tides', group_by: ['activity_code'] });
    expect(answer.cohort).toMatchObject({ matched_rows: 4, read_rows: 4 });
    expect(answer.totals).toMatchObject({
      award_years: 2,
      median_award_amount: 475,
      projects: 2,
      subprojects_counted: 0,
      total_award_amount: 950,
    });
    expect(dollarsBy(answer)).toEqual([
      ['P30', 900],
      ['R01', 50],
    ]);
    expect(answer.award_years.map(({ appl_id }) => appl_id)).toEqual([2001, 3001]);
  });

  it('counts them in its place when it is not', async () => {
    nih.projects([subprojectRow(2002, 300), subprojectRow(2003, 500), fundedRow(3001, 50)]);
    const answer = await analyze({ spending_categories: ['132'] });
    expect(answer.totals).toMatchObject({
      award_years: 3,
      projects: 2,
      subprojects_counted: 2,
      total_award_amount: 850,
    });
    expect(answer.award_years.map(({ appl_id }) => appl_id)).toEqual([2002, 2003, 3001]);
  });

  it('looks for the parent of the same award only, not of the same grant', async () => {
    // Last year's parent doesn't cover this year's subproject.
    nih.projects([
      centerRow(2001, 900, { fiscal_year: 2023, project_num: '5P30CA900500-11' }),
      subprojectRow(2002, 300),
    ]);
    const answer = await analyze({ text: 'tides' });
    expect(answer.totals).toMatchObject({
      award_years: 2,
      projects: 1,
      subprojects_counted: 1,
      total_award_amount: 1200,
    });
    expect(dollarsBy(answer)).toEqual([
      ['2023', 900],
      ['2024', 300],
    ]);
  });

  it('uncounts subprojects in the union when a later cohort brings the parent, and only there', async () => {
    nih.projects(
      servedBy({
        2024: [centerRow(2001, 900), fundedRow(3001, 50)],
        tides: [subprojectRow(2002, 300), subprojectRow(2003, 500), fundedRow(3002, 7)],
      }),
    );
    const first = await analyze({ fact_limit: 0, text: 'tides' });
    const canvas_id = canvasOf(first);
    expect(first.totals).toMatchObject({ subprojects_counted: 2, total_award_amount: 807 });
    expect(first.staged?.combined_totals).toBeNull();
    expect(first.staged?.combined_breakdowns).toEqual([]);

    const second = await analyze({ ...FY2024, canvas_id });
    expect(second.totals).toMatchObject({ award_years: 2, total_award_amount: 950 });
    // 900 + 50 + 7, with the $800 of subprojects inside the 900.
    expect(second.staged).toMatchObject({
      combined_totals: {
        award_years: 3,
        median_award_amount: 50,
        projects: 3,
        subprojects_counted: 0,
        total_award_amount: 957,
      },
      rows: 5,
    });
    expect(dollarsBy({ breakdowns: second.staged?.combined_breakdowns ?? [] })).toEqual([
      ['2024', 957],
    ]);
    expect(await rowsOf(canvas_id, 'SELECT SUM(award_amount) AS d FROM award_years')).toEqual([
      { d: 957 },
    ]);

    const again = await analyze({ canvas_id, text: 'tides' });
    expect(again.totals).toEqual(first.totals);
    expect(again.award_years).toHaveLength(3);
  });
});

describe('whether subprojects are in the set', () => {
  it.each([
    { name: 'text', input: { text: 'tides' }, includes: true },
    { name: 'a category', input: { spending_categories: ['132'] }, includes: true },
    { name: 'any other filter', input: FY2024, includes: false },
  ])('is among the filters of the cohort: $name', async ({ includes, input }) => {
    nih.projects([fundedRow(1001, 10)]);
    const { cohort, text } = await analyze(input);
    expect(cohort.filters.at(-1)).toEqual({
      filter: 'include_subprojects',
      values: [String(includes)],
    });
    expect(text).toContain(`include_subprojects: ${includes}`);
    expect(nih.requests.at(-1)?.body.criteria).toMatchObject(
      includes ? {} : { exclude_subprojects: true },
    );
  });
});

describe('the union of cohorts', () => {
  it('counts what they share once, median and breakdowns included', async () => {
    nih.projects(
      servedBy({
        2023: [fundedRow(1003, 40), fundedRow(1004, 80, { fiscal_year: 2023 })],
        2024: [fundedRow(1001, 10), fundedRow(1002, 20), fundedRow(1003, 40)],
      }),
    );
    const canvas_id = canvasOf(await analyze({ ...FY2024, fact_limit: 0 }));
    const { staged, totals } = await analyze({ canvas_id, fiscal_years: [2023] });
    expect(totals).toMatchObject({ award_years: 2, total_award_amount: 120 });
    expect(staged?.combined_totals).toEqual({
      active_award_amount: 150,
      active_award_years: 4,
      award_amount_spread: { min: 10, p25: 17.5, p75: 50, max: 80 },
      award_years: 4,
      award_years_without_amount: 0,
      first_fiscal_year: 2023,
      last_fiscal_year: 2024,
      median_award_amount: 30,
      multiyear_award_amount: null,
      multiyear_award_years: 0,
      multiyear_unknown_award_years: 0,
      projects: 4,
      subprojects_counted: 0,
      total_award_amount: 150,
    });
    expect(staged?.tables).toEqual([
      { name: 'award_years', row_count: 4 },
      { name: 'award_year_ics', row_count: 4 },
      { name: 'cohorts', row_count: 2 },
      { name: 'cohort_members', row_count: 5 },
    ]);
    expect(await rowsOf(canvas_id, 'SELECT SUM(award_amount) AS d FROM award_years')).toEqual([
      { d: 150 },
    ]);
  });

  it('is not totalled while any cohort is unfinished', async () => {
    const long = fundedRows(5001, 600, 10);
    nih.projects(servedBy({ 2024: fundedRows(1001, 2, 10) }));
    stopClock();
    const canvas_id = canvasOf(await analyze({ ...FY2024, fact_limit: 0 }));
    nih.projects((request) => {
      spendCall();
      return pageOf(long, request);
    });
    const unfinished = await analyze({ canvas_id, fiscal_years: [2023] });
    expect(unfinished.cohort.complete).toBe(false);
    expect(unfinished.guidance).toContain(`canvas_id ${canvas_id}`);
    expect(unfinished.guidance).not.toContain('group_offset');
    expect(unfinished.breakdowns).toEqual([]);
    expect(unfinished.staged).toMatchObject({ combined_breakdowns: [], combined_totals: null });

    // The finished one has its own totals still, and the union none.
    const finished = await analyze({ ...FY2024, canvas_id });
    expect(finished.totals).toMatchObject({ award_years: 2, total_award_amount: 20 });
    expect(finished.staged).toMatchObject({ combined_breakdowns: [], combined_totals: null });
    expect(finished.guidance).toBeNull();

    nih.projects(long);
    const done = await analyze({ canvas_id, fiscal_years: [2023] });
    expect(done.staged?.combined_totals).toMatchObject({
      award_years: 602,
      total_award_amount: 6020,
    });
  });
});

describe('multi-year awards and organization types on a canvas', () => {
  const typed = (code: string | null, name: string | null) => ({
    organization_type: { code, is_other: false, name },
  });
  const FY2025 = [
    fundedRow(1001, 2_500_000, {
      ...typed('10', 'SCHOOLS OF MEDICINE'),
      agency_ic_fundings: [paidBy('NCI', 2_000_000), paidBy('NIA', 500_000)],
      budget_end: '2030-09-29T00:00:00',
      budget_start: '2025-09-30T00:00:00',
      fiscal_year: 2025,
      multiyear_award_flag: 'Y',
    }),
    fundedRow(1002, 600_000, {
      ...typed('10', 'UNIVERSITY-WIDE'),
      budget_start: null,
      fiscal_year: 2025,
      multiyear_award_flag: 'N',
    }),
    fundedRow(1003, null, {
      ...typed('NP', 'Unavailable'),
      fiscal_year: 2025,
      multiyear_award_flag: 'Y',
    }),
  ];
  const FY2005 = [
    fundedRow(2001, 70_000, {
      ...typed(null, 'Independent Hospitals'),
      fiscal_year: 2005,
      multiyear_award_flag: null,
    }),
    fundedRow(2002, 8_000, {
      fiscal_year: 2005,
      multiyear_award_flag: null,
      organization_type: null,
    }),
  ];
  const GROUPS = { group_by: ['fiscal_year' as const, 'organization_type' as const] };

  /** Each group as its key, label, total, and the count and worth of its multi-year awards. */
  const figuresIn = (breakdowns: Analysis['breakdowns']) =>
    breakdowns.map(({ groups }) =>
      groups.map((group) => [
        group.key,
        group.label,
        group.total_award_amount,
        group.multiyear_award_years,
        group.multiyear_award_amount,
      ]),
    );

  const stageBoth = async () => {
    nih.projects(servedBy({ 2005: FY2005, 2025: FY2025 }));
    const first = await analyze({ fact_limit: 0, fiscal_years: [2025], ...GROUPS });
    const canvas_id = canvasOf(first);
    const second = await analyze({ canvas_id, fiscal_years: [2005], ...GROUPS });
    return { canvas_id, first, second };
  };

  it('are totalled for each cohort by itself and for all of them together', async () => {
    const { first, second } = await stageBoth();
    expect(first.totals).toMatchObject({
      median_award_amount: 1_550_000,
      multiyear_award_amount: 2_500_000,
      multiyear_award_years: 2,
      multiyear_unknown_award_years: 0,
      total_award_amount: 3_100_000,
    });
    expect(figuresIn(first.breakdowns)).toEqual([
      [['2025', null, 3_100_000, 2, 2_500_000]],
      [
        ['10', 'Higher education', 3_100_000, 1, 2_500_000],
        ['NP', 'Other nonprofits', null, 1, null],
      ],
    ]);

    expect(second.totals).toMatchObject({
      multiyear_award_amount: null,
      multiyear_award_years: null,
      multiyear_unknown_award_years: 2,
      total_award_amount: 78_000,
    });
    expect(figuresIn(second.breakdowns)).toEqual([
      [['2005', null, 78_000, null, null]],
      [[null, null, 78_000, null, null]],
    ]);

    // The first cohort comes back from the canvas here, not from NIH.
    expect(second.staged?.combined_totals).toMatchObject({
      award_years: 5,
      multiyear_award_amount: 2_500_000,
      multiyear_award_years: 2,
      multiyear_unknown_award_years: 2,
      total_award_amount: 3_178_000,
    });
    expect(figuresIn(second.staged?.combined_breakdowns ?? [])).toEqual([
      [
        ['2005', null, 78_000, null, null],
        ['2025', null, 3_100_000, 2, 2_500_000],
      ],
      [
        ['10', 'Higher education', 3_100_000, 1, 2_500_000],
        [null, null, 78_000, null, null],
        ['NP', 'Other nonprofits', null, 1, null],
      ],
    ]);
  });

  it('give a cohort read back from the canvas the figures and rows it had', async () => {
    const { canvas_id, first } = await stageBoth();
    const asked = nih.requests.length;
    const input = { fact_limit: 500, fiscal_years: [2025], ...GROUPS };
    const again = await analyze({ canvas_id, ...input });
    expect(nih.requests).toHaveLength(asked);
    expect({ breakdowns: again.breakdowns, totals: again.totals }).toEqual({
      breakdowns: first.breakdowns,
      totals: first.totals,
    });
    // And the rows are those of a cohort that never went near a canvas.
    expect(again.award_years).toEqual((await analyze(input)).award_years);
    expect(
      again.award_years.map((row) => [
        row.org_type_code,
        row.org_type_name,
        row.is_multiyear,
        row.budget_start,
        row.budget_end,
      ]),
    ).toEqual([
      ['10', 'SCHOOLS OF MEDICINE', true, '2025-09-30', '2030-09-29'],
      ['10', 'UNIVERSITY-WIDE', false, null, '2024-11-30'],
      ['NP', 'Unavailable', true, '2023-12-01', '2024-11-30'],
    ]);
  });

  it('can be queried in SQL, nulls included', async () => {
    const { canvas_id } = await stageBoth();
    expect(
      await rowsOf(
        canvas_id,
        'SELECT appl_id, org_type_code, org_type_name, is_multiyear, budget_start FROM award_years ORDER BY appl_id',
      ),
    ).toEqual([
      {
        appl_id: 1001,
        budget_start: '2025-09-30',
        is_multiyear: true,
        org_type_code: '10',
        org_type_name: 'SCHOOLS OF MEDICINE',
      },
      {
        appl_id: 1002,
        budget_start: null,
        is_multiyear: false,
        org_type_code: '10',
        org_type_name: 'UNIVERSITY-WIDE',
      },
      {
        appl_id: 1003,
        budget_start: '2023-12-01',
        is_multiyear: true,
        org_type_code: 'NP',
        org_type_name: 'Unavailable',
      },
      {
        appl_id: 2001,
        budget_start: '2023-12-01',
        is_multiyear: null,
        org_type_code: null,
        org_type_name: 'Independent Hospitals',
      },
      {
        appl_id: 2002,
        budget_start: '2023-12-01',
        is_multiyear: null,
        org_type_code: null,
        org_type_name: null,
      },
    ]);
    // Spread over the years it pays for, which takes both ends of the budget period.
    expect(
      await rowsOf(
        canvas_id,
        "SELECT ROUND(award_amount / (DATEDIFF('day', budget_start, budget_end) + 1) * 365) AS a_year FROM award_years WHERE is_multiyear AND award_amount IS NOT NULL",
      ),
    ).toEqual([{ a_year: 499_726 }]);
  });

  it('give each funder of a multi-year award its own part', async () => {
    nih.projects(FY2025);
    const { breakdowns } = await analyze({ fiscal_years: [2025], group_by: ['funding_ic'] });
    expect(figuresIn(breakdowns)).toEqual([
      [
        ['NCI', 'National Cancer Institute', 2_600_000, 2, 2_000_000],
        ['NIA', 'National Institute on Aging', 500_000, 1, 500_000],
      ],
    ]);
  });
});

describe('an organization type an answer returned', () => {
  /** Types as RePORTER publishes them: a doubled space, a school typed in by hand, words for no name, no code. */
  const PUBLISHED = [
    { code: '10', name: 'COLLEGE OF  SOCIAL AND BEHAVIORAL SCIENCES' },
    { code: '10', name: 'UNIVERSITY OF THE TIDES' },
    { code: '20', name: 'Research Institutes' },
    { code: '10', name: 'SCHOOLS OF PODIATRY' },
    { code: null, name: 'Independent Hospitals' },
    { code: 'NP', name: 'N/A' },
    { code: null, name: 'Unavailable' },
  ];
  const ROWS = PUBLISHED.map(({ code, name }, index) =>
    fundedRow(1001 + index, 10, { organization_type: { code, is_other: true, name } }),
  );

  /** Finds rows by the whole code or name, in any case, with the spaces as they are on file. */
  const answerByType = () =>
    nih.projects((request) => {
      const { organization_type: wanted } = request.body.criteria as {
        organization_type?: string[];
      };
      const held = ({ organization_type: type }: SourceProject) =>
        wanted === undefined ||
        wanted.some((value) =>
          [type?.code, type?.name].some((part) => part?.toUpperCase() === value.toUpperCase()),
        );
      return pageOf(ROWS.filter(held), request);
    });

  it.each(ROWS.map(({ appl_id, organization_type }) => ({ appl_id, ...organization_type })))(
    'finds the award it came from when it is sent back: $code, $name',
    async ({ appl_id }) => {
      answerByType();
      const { award_years } = await analyze(FY2024);
      const row = award_years.find((listed) => listed.appl_id === appl_id);
      for (const type of [row?.org_type_code, row?.org_type_name]) {
        if (!type) continue;
        const found = await analyze({ ...FY2024, organization_types: [type] });
        expect(
          found.award_years.map((listed) => listed.appl_id),
          type,
        ).toContain(appl_id);
      }
    },
  );
});

describe('breakdowns', () => {
  it('come one for each dimension, which a repeat does not double', async () => {
    nih.projects([
      fundedRow(1001, 100, { agency_ic_fundings: [paidBy('NCI', 60), paidBy('NIA', 40)] }),
      fundedRow(1002, 30, { agency_ic_fundings: null }),
    ]);
    const answer = await analyze({
      ...FY2024,
      group_by: ['funding_ic', 'administering_ic', 'funding_ic'],
    });
    expect(
      answer.breakdowns.map(({ counts_overlap, dimension }) => [dimension, counts_overlap]),
    ).toEqual([
      ['funding_ic', true],
      ['administering_ic', false],
    ]);
    expect(dollarsBy(answer, 0)).toEqual([
      ['NCI', 60],
      ['NIA', 40],
      [null, 30],
    ]);
    expect(dollarsBy(answer, 1)).toEqual([['NCI', 130]]);
  });

  it('are by fiscal year unless told otherwise', async () => {
    nih.projects([fundedRow(1001, 1, { fiscal_year: 2023 }), fundedRow(1002, 2)]);
    const answer = await analyze({ agencies: ['NCI'] });
    expect(answer.breakdowns.map(({ dimension }) => dimension)).toEqual(['fiscal_year']);
    expect(answer.totals).toMatchObject({ first_fiscal_year: 2023, last_fiscal_year: 2024 });
  });

  it('are cut to the largest groups, or the latest years, and the totals are not', async () => {
    const at = (name: string) => {
      const { organization } = projectRow();
      return organization && { ...organization, org_ipf_code: name, org_name: name };
    };
    nih.projects([
      fundedRow(1001, 5, { fiscal_year: 2021, organization: at('SMALL') }),
      fundedRow(1002, 50, { fiscal_year: 2022, organization: at('LARGE') }),
      fundedRow(1003, 20, { fiscal_year: 2023, organization: at('MIDDLE') }),
    ]);
    const answer = await analyze({
      agencies: ['NCI'],
      group_by: ['organization', 'fiscal_year'],
      group_limit: 2,
    });
    expect(dollarsBy(answer, 0)).toEqual([
      ['LARGE', 50],
      ['MIDDLE', 20],
    ]);
    expect(dollarsBy(answer, 1)).toEqual([
      ['2022', 50],
      ['2023', 20],
    ]);
    expect(answer.breakdowns.map(({ group_count, shown }) => [shown, group_count])).toEqual([
      [2, 3],
      [2, 3],
    ]);
    expect(answer.truncated).toBe(true);
    expect(answer.totals?.total_award_amount).toBe(75);
  });

  it('pages completed groups on the same canvas, keeping ascending slices of the latest years', async () => {
    nih.projects(
      Array.from({ length: 5 }, (_, i) =>
        fundedRow(1001 + i, i + 1, {
          fiscal_year: 2020 + i,
          opportunity_number: i < 2 ? null : 'PA-20-001',
        }),
      ),
    );
    const input = { agencies: ['NCI'], group_limit: 2, fact_limit: 0 };
    const first = await analyze({ ...input, group_by: ['fiscal_year', 'opportunity_number'] });
    const canvas_id = canvasOf(first);
    expect(dollarsBy(first)).toEqual([
      ['2023', 4],
      ['2024', 5],
    ]);
    expect(dollarsBy(first, 1)).toEqual([
      ['PA-20-001', 12],
      [null, 3],
    ]);
    expect(first.breakdowns).toMatchObject([
      { offset: 0, next_offset: 2 },
      { offset: 0, next_offset: null },
    ]);
    expect(first.guidance).toContain('group_offset 2');
    expect(first.text).toContain('group_offset 2 and the returned canvas_id');
    expect(first.text).toContain(`**Canvas:** \`${canvas_id}\``);
    for (const [group_offset, keys, next] of [
      [2, ['2021', '2022'], 4],
      [4, ['2020'], null],
      [5, [], null],
      [7, [], null],
    ] as const) {
      const page = await analyze({
        ...input,
        canvas_id,
        group_offset,
        group_by: ['fiscal_year', 'opportunity_number'],
      });
      expect(page.breakdowns[0]?.groups.map(({ key }) => key)).toEqual(keys);
      expect(page.breakdowns).toMatchObject([
        { offset: group_offset, group_count: 5, next_offset: next, shown: keys.length },
        { offset: group_offset, group_count: 2, next_offset: null, shown: 0, groups: [] },
      ]);
      expect(page.text).toContain(`Offset: ${group_offset}. Next offset: ${next ?? 'none'}.`);
      expect(page.truncated).toBe(next !== null);
      if (next === null) expect(page.guidance).toBeNull();
      expect(page.totals).toMatchObject({
        total_award_amount: 15,
        award_amount_spread: { min: 1, max: 5, p25: 2, p75: 4 },
      });
      expect(page.staged).toMatchObject({ canvas_id, rows: 5 });
    }
    expect(liveCanvases()).toBe(1);
    expect(nih.requests).toHaveLength(1);
  });

  it('are whole at exactly the limit', async () => {
    nih.projects([fundedRow(1001, 5, { fiscal_year: 2021 }), fundedRow(1002, 50)]);
    const answer = await analyze({ agencies: ['NCI'], group_limit: 2 });
    expect(answer.truncated).toBe(false);
  });

  it('of the union count toward truncated too', async () => {
    nih.projects(
      servedBy({
        2023: [fundedRow(1002, 2, { fiscal_year: 2023 })],
        2024: [fundedRow(1001, 1)],
      }),
    );
    const canvas_id = canvasOf(await analyze({ ...FY2024, fact_limit: 0 }));
    // One year in the cohort, two in the union.
    const second = await analyze({ canvas_id, fiscal_years: [2023], group_limit: 1 });
    expect(second.breakdowns[0]).toMatchObject({ group_count: 1, shown: 1 });
    expect(second.staged?.combined_breakdowns[0]).toMatchObject({ group_count: 2, shown: 1 });
    expect(second.truncated).toBe(true);
    expect(second.guidance).toContain('group_offset 1');
    expect(second.staged?.combined_breakdowns[0]?.next_offset).toBe(1);
    const last = await analyze({
      canvas_id,
      fiscal_years: [2023],
      group_limit: 1,
      group_offset: 1,
    });
    expect(last.breakdowns[0]).toMatchObject({ group_count: 1, shown: 0, next_offset: null });
    expect(last.staged?.combined_breakdowns[0]).toMatchObject({
      offset: 1,
      group_count: 2,
      shown: 1,
      groups: [{ key: '2023', total_award_amount: 2 }],
      next_offset: null,
    });
    expect(last.truncated).toBe(false);
    expect(last.guidance).toBeNull();
    expect(last.text).toContain('1 of 2 groups shown.');
    expect(nih.requests).toHaveLength(2);
  });
});

describe('truncated', () => {
  const at = (applId: number, fiscal_year: number) => fundedRow(applId, 10, { fiscal_year });

  it('names each list that was cut', async () => {
    nih.projects([at(1001, 2021), at(1002, 2022), at(1003, 2023)]);
    const one = await analyze({ agencies: ['NCI'], fact_limit: 1 });
    expect(one.truncated).toBe(true);
    expect(one.text).toContain('**Truncated:** yes: award-years');
    const both = await analyze({ agencies: ['NCI'], fact_limit: 1, group_limit: 2 });
    expect(both.text).toContain('**Truncated:** yes: award-years, by fiscal_year');
  });

  it('is not set by award-years that the caller asked to leave out', async () => {
    nih.projects([at(1001, 2021), at(1002, 2022), at(1003, 2023)]);
    const answer = await analyze({ agencies: ['NCI'], fact_limit: 0 });
    expect(answer).toMatchObject({ award_years: [], totals: { award_years: 3 }, truncated: false });
    expect(answer.text).toContain('**Truncated:** no');
    expect(answer.text).toContain('### Award-years (0 of 3 listed)');
    expect((await analyze({ agencies: ['NCI'], fact_limit: 0, group_limit: 2 })).truncated).toBe(
      true,
    );
  });
});

describe('what is listed and what is staged', () => {
  it('lists the lowest appl_ids, and stages the rows once there are more than it lists', async () => {
    nih.projects(fundedRows(1001, 3, 10));
    const whole = await analyze({ ...FY2024, fact_limit: 3 });
    expect(whole).toMatchObject({ staged: null, truncated: false });
    expect(whole.award_years).toHaveLength(3);
    expect(whole.text).toContain('Nothing was staged.');
    expect(liveCanvases()).toBe(0);

    const cut = await analyze({ ...FY2024, fact_limit: 2 });
    expect(cut.award_years.map(({ appl_id }) => appl_id)).toEqual([1001, 1002]);
    expect(cut.truncated).toBe(true);
    expect(cut.staged).toMatchObject({ combined_totals: null, rows: 3 });
    expect(liveCanvases()).toBe(1);
  });

  it('lists ten unless told otherwise', async () => {
    nih.projects(fundedRows(1001, 11, 10));
    const answer = await analyze(FY2024);
    expect(answer.award_years).toHaveLength(10);
    expect(answer.staged?.rows).toBe(11);
  });

  it('counts the rows read, not the rows that count, when it decides to stage', async () => {
    nih.projects([centerRow(2001, 900), subprojectRow(2002, 300), subprojectRow(2003, 500)]);
    const answer = await analyze({ fact_limit: 1, text: 'tides' });
    expect(answer.award_years.map(({ appl_id }) => appl_id)).toEqual([2001]);
    expect(answer.truncated).toBe(false);
    expect(answer.staged?.rows).toBe(3);
  });

  it('always stages with fact_limit 0, even a cohort that is empty', async () => {
    nih.projects([]);
    const answer = await analyze({ ...FY2024, fact_limit: 0 });
    expect(answer).toMatchObject({
      award_years: [],
      cohort: { complete: true, matched_rows: 0, read_rows: 0 },
      staged: { rows: 0 },
      truncated: false,
    });
  });

  it('stages a small cohort when a canvas is given', async () => {
    nih.projects(servedBy({ 2023: fundedRows(2001, 1, 10), 2024: fundedRows(1001, 1, 10) }));
    const canvas_id = canvasOf(await analyze({ ...FY2024, fact_limit: 0 }));
    const answer = await analyze({ canvas_id, fact_limit: 500, fiscal_years: [2023] });
    expect(answer.staged).toMatchObject({ canvas_id, rows: 2 });
  });

  it('takes a blank canvas_id for none', async () => {
    nih.projects(fundedRows(1001, 1, 10));
    expect((await analyze({ ...FY2024, canvas_id: '' })).staged).toBeNull();
  });

  it('says how to query the rows and when they expire', async () => {
    stopClock(Date.UTC(2026, 11, 21, 15));
    startCanvas();
    nih.projects(fundedRows(1001, 1, 10));
    const { staged, text } = await analyze({ ...FY2024, fact_limit: 0 });
    expect(staged?.next_step).toBe(
      'Call nihreporter_dataframe_describe with this canvas_id for tables and columns, then nihreporter_dataframe_query.',
    );
    expect(staged?.expires_at).toBe('2026-12-22T15:00:00.000Z');
    expect(text).toContain(staged?.next_step);
    expect(text).toContain('2026-12-22T15:00:00.000Z');
  });
});

describe('a cohort with nothing to add up', () => {
  it('has zero award-years and null amounts when nothing matched', async () => {
    nih.projects([]);
    const answer = await analyze(FY2024);
    // The notice at the end does say what to do next, so this must not deny it.
    expect(answer.guidance).toBeNull();
    expect(answer.text).toContain('**Guidance:** none, since every row has been read');
    expect(answer.totals).toEqual({
      active_award_amount: null,
      active_award_years: 0,
      award_amount_spread: null,
      award_years: 0,
      award_years_without_amount: 0,
      first_fiscal_year: null,
      last_fiscal_year: null,
      median_award_amount: null,
      multiyear_award_amount: null,
      multiyear_award_years: null,
      multiyear_unknown_award_years: 0,
      projects: 0,
      subprojects_counted: 0,
      total_award_amount: null,
    });
    expect(answer.breakdowns).toEqual([
      {
        counts_overlap: false,
        dimension: 'fiscal_year',
        group_count: 0,
        groups: [],
        shown: 0,
        offset: 0,
        next_offset: null,
      },
    ]);
  });

  it('has a null total, never $0, when no row carries an amount', async () => {
    nih.projects([fundedRow(1001, null), fundedRow(1002, null)]);
    const answer = await analyze(FY2024);
    expect(answer.totals).toMatchObject({
      active_award_amount: null,
      award_years: 2,
      award_years_without_amount: 2,
      median_award_amount: null,
      total_award_amount: null,
    });
    expect(answer.text).not.toContain('$0');
  });

  it('is totalled from rows that leave fields out', async () => {
    // Everything but the identity is missing, not null, as the source does with fields it has nothing for.
    const bare = { appl_id: 1001, fiscal_year: 2024 } as SourceProject;
    nih.projects([bare, fundedRow(1002, 30)]);
    const answer = await analyze({ ...FY2024, group_by: ['organization'] });
    expect(answer.totals).toMatchObject({
      active_award_years: 1,
      award_years: 2,
      award_years_without_amount: 1,
      projects: 2,
      total_award_amount: 30,
    });
    expect(dollarsBy(answer)).toEqual([
      ['9900001', 30],
      [null, null],
    ]);
  });
});

describe('the title of an award', () => {
  it('is in the listed rows and in SQL, so that a project can be named', async () => {
    nih.projects([
      fundedRow(1001, 10, { project_title: 'Tides and\n  time' }),
      fundedRow(1002, 20, { project_title: null }),
    ]);
    const answer = await analyze({ ...FY2024, canvas_id: undefined, fact_limit: 1 });
    expect(answer.award_years[0]).toMatchObject({ appl_id: 1001, title: 'Tides and time' });
    expect(answer.text).toContain('Tides and time');
    expect(
      await rowsOf(canvasOf(answer), 'SELECT appl_id, title FROM award_years ORDER BY appl_id'),
    ).toEqual([
      { appl_id: 1001, title: 'Tides and time' },
      { appl_id: 1002, title: null },
    ]);
  });
});

describe('the text beside the structure', () => {
  /** How a value may read in text. */
  const readings = (value: boolean | number | string | null): string[] => {
    if (value === null) return ['not reported', 'none'];
    if (typeof value === 'boolean') return value ? ['yes', 'true'] : ['no', 'false'];
    if (typeof value === 'number') return [String(value), `$${value.toLocaleString('en-US')}`];
    return [value];
  };

  it('carries every value of a full answer', async () => {
    nih.projects(
      servedBy({
        2023: [
          centerRow(2001, 900_001, { fiscal_year: 2023, multiyear_award_flag: 'Y' }),
          fundedRow(3001, 50_003, { multiyear_award_flag: null }),
        ],
        tides: [subprojectRow(2002, 300_007), subprojectRow(2003, null), fundedRow(3002, 7011)],
      }),
    );
    const canvas_id = canvasOf(await analyze({ fact_limit: 0, text: 'tides' }));
    const { text, ...answer } = await analyze({
      canvas_id,
      fact_limit: 1000,
      fiscal_years: [2023],
      group_by: ['fiscal_year', 'funding_ic', 'organization'],
      group_limit: 1,
    });
    expect(answer.staged?.combined_totals).not.toBeNull();
    expect(answer.staged?.cohorts).toHaveLength(2);
    expect(answer.clamped).toEqual([{ applied: 500, input: 'fact_limit', requested: 1000 }]);

    const leaves = leavesOf(answer);
    expect(leaves.length).toBeGreaterThan(150);
    const missing = leaves
      .filter(({ value }) => !readings(value).some((reading) => text.includes(reading)))
      .map(({ name, value }) => `${name}: ${value}`);
    expect(missing).toEqual([]);
  });

  it('carries every value of an unfinished answer', async () => {
    stopClock();
    nih.projects((request) => {
      spendCall();
      return pageOf(fundedRows(1001, 700, 10), request);
    });
    const { text, ...answer } = await analyze(FY2024);
    expect(answer.guidance).not.toBeNull();
    const missing = leavesOf(answer)
      // The guidance has its canvas id as code, so that a copied one carries no escapes.
      .map((leaf) =>
        leaf.name === 'guidance'
          ? { ...leaf, value: String(leaf.value).replace(canvasOf({ ...answer, text }), '`$&`') }
          : leaf,
      )
      .filter(({ value }) => !readings(value).some((reading) => text.includes(reading)))
      .map(({ name, value }) => `${name}: ${value}`);
    expect(missing).toEqual([]);
  });
});
