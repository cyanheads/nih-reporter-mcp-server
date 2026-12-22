/**
 * @fileoverview What an analysis says about its own figures: each notice by itself, in the singular and the
 * plural, and several joined into one.
 * @module tests/mcp-server/tools/definitions/analyze-funding-notices.test
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fundedRow, fundedRows, subprojectRow } from '../../../fixtures/funded-rows.js';
import { spendCall, stopClock, useCanvas } from '../../../helpers/canvas.js';
import { pageOf, useFakeNih } from '../../../helpers/fake-nih.js';
import { type Analysis, analyze } from '../../../helpers/funding-tools.js';

useCanvas();
const nih = useFakeNih({ requestIntervalMs: 0 });

const FY2024 = { fiscal_years: [2024] };

afterEach(() => {
  vi.useRealTimers();
});

/** Asserts that the notice is these sentences and nothing else, in the structure and in the text. */
function expectNotice({ notice, text }: Analysis, ...sentences: string[]): void {
  for (const sentence of sentences) expect(notice).toContain(sentence);
  expect(notice).toHaveLength(sentences.join(' ').length);
  expect(text).toContain(`> ${notice}`);
}

describe('no notice', () => {
  it('comes with figures that need none', async () => {
    nih.projects([fundedRow(1001, 10), fundedRow(1002, 20)]);
    const answer = await analyze({ ...FY2024, org_names: ['LAKEHOLLOW'] });
    expect(answer.notice).toBeUndefined();
    expect(answer).toMatchObject({ clamped: [], code_resolution: [], unmatched_values: [] });
  });
});

describe('a cohort without a match', () => {
  it('says what to do next', async () => {
    nih.projects([]);
    expectNotice(
      await analyze(FY2024),
      'No award-years matched. Drop the narrowest filter and call nihreporter_analyze_funding again.',
    );
  });
});

describe('a fiscal year that is still open', () => {
  const OPEN = (year: number) =>
    `FY${year} is still being awarded, so it isn't comparable with earlier years.`;
  const rows = [2025, 2026, 2027].map((fiscal_year, index) =>
    fundedRow(1001 + index, 10, { fiscal_year }),
  );

  it.each([
    {
      name: 'on the last day of FY2026',
      at: Date.UTC(2026, 8, 30, 23, 59, 59),
      open: [2026, 2027],
    },
    { name: 'on October 1, when FY2027 starts', at: Date.UTC(2026, 9, 1), open: [2027] },
    { name: 'in January, in the middle of FY2027', at: Date.UTC(2027, 0, 1), open: [2027] },
  ])('is named $name', async ({ at, open }) => {
    stopClock(at);
    nih.projects(rows);
    expectNotice(await analyze({ agencies: ['NCI'] }), ...open.map(OPEN));
  });

  it('is not named once it is over', async () => {
    stopClock(Date.UTC(2027, 9, 1));
    nih.projects(rows);
    expect((await analyze({ agencies: ['NCI'] })).notice).toBeUndefined();
  });
});

describe('award-years without an amount', () => {
  it.each([
    {
      count: 1,
      says: '1 award-year carries no published amount and is not in the total.',
    },
    {
      count: 2,
      says: '2 award-years carry no published amount and are not in the total.',
    },
  ])('are counted out: $count', async ({ count, says }) => {
    nih.projects([
      fundedRow(1001, 10),
      ...Array.from({ length: count }, (_, index) => fundedRow(1002 + index, null)),
    ]);
    expectNotice(await analyze(FY2024), says);
  });
});

describe('subprojects that stand in for a parent award', () => {
  it.each([
    {
      count: 1,
      says: /^1 subproject matched where its parent award didn't, and is counted in its place\. NIH's amounts for a center's subprojects can add up to more than the center's own award\.$/,
    },
    {
      count: 2,
      says: /^2 subprojects matched where their parent award didn't, and are counted in place of their parents\. NIH's amounts for a center's subprojects can add up to more than the center's own award\.$/,
    },
  ])('are said to: $count', async ({ count, says }) => {
    nih.projects(Array.from({ length: count }, (_, index) => subprojectRow(2001 + index, 10)));
    const answer = await analyze({ text: 'tides' });
    expect(answer.notice).toMatch(says);
    expect(answer.text).toContain(`> ${answer.notice}`);
  });
});

describe('values that nothing in the cohort carries', () => {
  it.each([
    {
      name: 'one',
      org_names: ['LAKEHOLLOW', 'OREGON HEALTH AND SCIENCE UNIVERSITY'],
      unmatched: ['OREGON HEALTH AND SCIENCE UNIVERSITY'],
      says: 'Nothing in this set matches "OREGON HEALTH AND SCIENCE UNIVERSITY". Check the spelling, or search one distinctive word alone.',
    },
    {
      name: 'two',
      org_names: ['GULLHAVEN', 'LAKEHOLLOW', 'WESTERMOOR'],
      unmatched: ['GULLHAVEN', 'WESTERMOOR'],
      says: 'Nothing in this set matches "GULLHAVEN", "WESTERMOOR". Check the spelling, or search one distinctive word alone.',
    },
  ])('are named: $name', async ({ org_names, says, unmatched }) => {
    nih.projects(fundedRows(1001, 2, 10));
    const answer = await analyze({ org_names });
    expect(answer.unmatched_values).toEqual(
      unmatched.map((value) => ({ filter: 'org_names', value })),
    );
    expectNotice(answer, says);
    for (const value of unmatched) expect(answer.text).toContain(`org_names: "${value}"`);
  });

  it('are found among subprojects that do not count', async () => {
    // The subproject alone is at the organization asked for, so the value did match something.
    nih.projects([
      fundedRow(1001, 10, { project_num: '5P30CA900500-12' }),
      subprojectRow(1002, 5, { opportunity_number: 'RFA-CA-00-002' }),
    ]);
    const answer = await analyze({
      opportunity_numbers: ['PAR-00-001', 'RFA-CA-00-002'],
      text: 'tides',
    });
    expect(answer.totals?.award_years).toBe(1);
    expect(answer.unmatched_values).toEqual([]);
  });

  it('are not looked for before the cohort is complete', async () => {
    stopClock();
    nih.projects((request) => {
      spendCall();
      return pageOf(fundedRows(1001, 600, 10), request);
    });
    const answer = await analyze({ org_names: ['GULLHAVEN'] });
    expect(answer.cohort.complete).toBe(false);
    expect(answer.unmatched_values).toBeNull();
    expect(answer.text).toContain('**Values found on no award in the set:** not checked');
    expect(answer.notice).not.toContain('GULLHAVEN');
  });
});

describe('a year without spending categories', () => {
  const missing = (years: string) =>
    `This set holds no award from ${years}. NIH assigns spending categories to its own awards only, from FY2008, after the year has closed, so an empty year can be missing data and not zero funding.`;

  it.each([
    { name: 'one', fiscal_years: [2023, 2024], says: missing('FY2023') },
    { name: 'two', fiscal_years: [2022, 2023, 2024], says: missing('FY2022 or FY2023') },
  ])('is named: $name', async ({ fiscal_years, says }) => {
    nih.projects([fundedRow(1001, 10)]);
    expectNotice(await analyze({ fiscal_years, spending_categories: ['132'] }), says);
  });

  it('is not remarked on when no category was asked for', async () => {
    nih.projects([fundedRow(1001, 10)]);
    expect((await analyze({ fiscal_years: [2023, 2024] })).notice).toBeUndefined();
  });
});

describe('agency_role funding', () => {
  it('says whose money the totals are', async () => {
    nih.projects([fundedRow(1001, 10)]);
    expectNotice(
      await analyze({ agencies: ['NCI'], agency_role: 'funding' }),
      'Totals are whole awards. For what each IC paid, read the funding_ic breakdown.',
    );
  });
});

describe('counts above their cap', () => {
  it('are named with what they were served as', async () => {
    nih.projects([fundedRow(1001, 10)]);
    const answer = await analyze({ ...FY2024, fact_limit: 501, group_limit: 9999 });
    expect(answer.clamped).toEqual([
      { applied: 500, input: 'group_limit', requested: 9999 },
      { applied: 500, input: 'fact_limit', requested: 501 },
    ]);
    expect(answer.notice).toMatch(/group_limit 9999\b.*\b500\b.*fact_limit 501\b.*\b500\b/);
    expect(answer.text).toContain(`> ${answer.notice}`);
    expect(answer.text).toContain('group_limit: 9999 requested, 500 applied');
  });

  it('are not remarked on at the cap', async () => {
    nih.projects([fundedRow(1001, 10)]);
    const answer = await analyze({ ...FY2024, fact_limit: 500, group_limit: 500 });
    expect(answer.clamped).toEqual([]);
    expect(answer.notice).toBeUndefined();
  });
});

describe('several at once', () => {
  it('are joined into one notice that leaves none out', async () => {
    stopClock();
    nih.projects([
      subprojectRow(2001, 10, { fiscal_year: 2027 }),
      subprojectRow(2002, null, { fiscal_year: 2027 }),
    ]);
    const answer = await analyze({
      agencies: ['NCI'],
      agency_role: 'funding',
      fiscal_years: [2023, 2027],
      org_names: ['GULLHAVEN'],
      spending_categories: ['132'],
    });
    expectNotice(
      answer,
      'Nothing in this set matches "GULLHAVEN". Check the spelling, or search one distinctive word alone.',
      'This set holds no award from FY2023. NIH assigns spending categories to its own awards only, from FY2008, after the year has closed, so an empty year can be missing data and not zero funding.',
      "FY2027 is still being awarded, so it isn't comparable with earlier years.",
      '1 award-year carries no published amount and is not in the total.',
      "2 subprojects matched where their parent award didn't, and are counted in place of their parents.",
      "NIH's amounts for a center's subprojects can add up to more than the center's own award.",
      'Totals are whole awards. For what each IC paid, read the funding_ic breakdown.',
    );
  });

  it('go with a cohort that matched nothing', async () => {
    nih.projects([]);
    expectNotice(
      await analyze({ ...FY2024, org_names: ['GULLHAVEN'] }),
      'No award-years matched. Drop the narrowest filter and call nihreporter_analyze_funding again.',
      'Nothing in this set matches "GULLHAVEN". Check the spelling, or search one distinctive word alone.',
    );
  });
});

describe('codes that were rewritten', () => {
  it('are reported beside the answer', async () => {
    nih.projects([fundedRow(1001, 10)]);
    const answer = await analyze({ agencies: ['CA'] });
    expect(answer.code_resolution).toMatchObject([
      { input: 'agencies', sent_as: 'NCI', status: 'normalized', value: 'CA' },
    ]);
    expect(answer.cohort.filters).toContainEqual({ filter: 'agencies', values: ['NCI'] });
    expect(answer.text).toContain('agencies: "CA" sent as "NCI" (normalized)');
  });
});
