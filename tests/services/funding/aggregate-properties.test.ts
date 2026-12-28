/**
 * @fileoverview What holds for any set of award-years: the order they arrive in never matters, and no dollar
 * is lost or counted twice. Values come from small pools, so rows often share ids, numbers, years, and names.
 * @module tests/services/funding/aggregate-properties.test
 */

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { aggregateAwards, DIMENSIONS } from '@/services/funding/aggregate-awards.js';
import type { AwardRow } from '@/services/funding/award-row.js';
import { award } from '../../helpers/award-rows.js';

const oneOf = <T>(...values: readonly T[]) => fc.constantFrom(...values);
const dollars = fc.oneof(oneOf(null, 0, 1, 250_000), fc.integer({ min: 0, max: 5_000_000 }));

const anyRow: fc.Arbitrary<AwardRow> = fc
  .record({
    activity_code: oneOf(null, 'P30', 'R01', 'R21'),
    agency_ic_admin: oneOf(null, { abbreviation: 'NCI' }, { abbreviation: 'NIA' }),
    agency_ic_fundings: fc.option(
      fc.array(
        fc.record({ abbreviation: oneOf(null, 'NCI', 'NIA', 'NHLBI'), total_cost: dollars }),
        {
          maxLength: 3,
        },
      ),
    ),
    appl_id: fc.integer({ min: 1, max: 15 }),
    award_amount: dollars,
    award_type: oneOf(null, '1', '3', '5'),
    fiscal_year: fc.integer({ min: 2020, max: 2023 }),
    full_study_section: fc.record({
      name: oneOf(null, 'Tidal Studies', 'Tides and Currents'),
      srg_code: oneOf(null, 'TIDE', 'ZRG1'),
    }),
    is_active: oneOf(null, false, true),
    multiyear_award_flag: oneOf(null, 'N', 'Y'),
    organization: fc.record({
      dept_type: oneOf(null, 'NONE', 'ZOOLOGY'),
      org_country: oneOf(null, 'NEW ZEALAND', 'UNITED STATES'),
      org_ipf_code: oneOf(null, '9900001', '9900077'),
      org_name: oneOf(null, 'WESTERMOOR COLLEGE', 'WESTERMOOR UNIVERSITY'),
      org_state: oneOf(null, 'ME', 'MN'),
    }),
    organization_type: fc.record({
      code: oneOf(null, '10', 'NP'),
      name: oneOf(null, 'SCHOOLS OF MEDICINE', 'Unavailable'),
    }),
    project_num: oneOf(null, '5P30CA900010-10', '5P30CA900010-11', '75N99900D00001-0-1'),
    subproject_id: oneOf(null, null, '0001', '0002'),
  })
  .map((fields) =>
    award({
      ...fields,
      core_project_num: fields.project_num?.startsWith('5P30') ? 'P30CA900010' : null,
    }),
  );

const anyRows = fc.array(anyRow, { maxLength: 20 });

const inAnyOrder = anyRows.chain((rows) =>
  fc.record({
    rows: fc.constant(rows),
    shuffled: fc.shuffledSubarray(rows, { minLength: rows.length }),
  }),
);

const amountIn = (figures: readonly { total_award_amount: number | null }[]) =>
  figures.reduce((sum, figure) => sum + (figure.total_award_amount ?? 0), 0);

describe('aggregateAwards, for any rows', () => {
  it('gives the same answer in any order', async () => {
    await fc.assert(
      fc.property(inAnyOrder, ({ rows, shuffled }) => {
        expect(aggregateAwards(shuffled, DIMENSIONS)).toEqual(aggregateAwards(rows, DIMENSIONS));
      }),
    );
  });

  it('gives the same answer when every row is read twice', async () => {
    await fc.assert(
      fc.property(anyRows, (rows) => {
        expect(aggregateAwards([...rows, ...rows], DIMENSIONS)).toEqual(
          aggregateAwards(rows, DIMENSIONS),
        );
      }),
    );
  });

  it("adds nothing for subprojects of a parent it already has, whatever they're worth", async () => {
    await fc.assert(
      fc.property(anyRows, dollars, (rows, award_amount) => {
        const covered = rows
          .filter((row) => row.subproject_id === null && row.project_num !== null)
          .map((parent, index) => ({
            ...parent,
            appl_id: 1_000 + index,
            award_amount,
            subproject_id: '0009',
          }));
        expect(aggregateAwards([...rows, ...covered], DIMENSIONS)).toEqual(
          aggregateAwards(rows, DIMENSIONS),
        );
      }),
    );
  });

  it('splits the whole total between the groups of every dimension', async () => {
    await fc.assert(
      fc.property(anyRows, (rows) => {
        const { breakdowns, totals } = aggregateAwards(rows, DIMENSIONS);
        for (const { dimension, groups } of breakdowns) {
          expect(amountIn(groups), dimension).toBe(amountIn([totals]));
        }
      }),
    );
  });

  it('splits what multi-year awards are worth between the groups of every dimension', async () => {
    const worth = (figures: readonly { multiyear_award_amount: number | null }[]) =>
      figures.reduce((sum, figure) => sum + (figure.multiyear_award_amount ?? 0), 0);
    const known = award({
      appl_id: 99,
      award_amount: 5,
      multiyear_award_flag: 'Y',
      project_num: '5R01CA900001-03',
    });
    await fc.assert(
      fc.property(anyRows, (rows) => {
        const { breakdowns, totals } = aggregateAwards([...rows, known], DIMENSIONS);
        expect(worth([totals])).toBe(worth([aggregateAwards(rows, []).totals]) + 5);
        for (const { dimension, groups } of breakdowns) {
          expect(worth(groups), dimension).toBe(worth([totals]));
        }
      }),
    );
  });

  it('counts each award-year as multi-year, not multi-year, or unknown, and is silent only when all are unknown', async () => {
    await fc.assert(
      fc.property(anyRows, (rows) => {
        const { totals } = aggregateAwards(rows, []);
        const unmarked = aggregateAwards(
          rows.map((row) => ({ ...row, is_multiyear: null })),
          [],
        ).totals;
        const { award_years, multiyear_award_years, multiyear_unknown_award_years } = totals;
        const known = award_years - multiyear_unknown_award_years;
        expect(multiyear_award_years === null).toBe(known === 0);
        expect(multiyear_award_years ?? 0).toBeLessThanOrEqual(known);
        expect(unmarked.multiyear_unknown_award_years).toBe(award_years);
      }),
    );
  });

  it('puts every award-year in one group of each dimension, funders aside', async () => {
    await fc.assert(
      fc.property(anyRows, (rows) => {
        const { breakdowns, totals } = aggregateAwards(rows, DIMENSIONS);
        for (const { counts_overlap, dimension, groups } of breakdowns) {
          const awardYears = groups.reduce((sum, group) => sum + group.award_years, 0);
          if (counts_overlap)
            expect(awardYears, dimension).toBeGreaterThanOrEqual(totals.award_years);
          else expect(awardYears, dimension).toBe(totals.award_years);
        }
      }),
    );
  });

  it('orders award_amount_spread around the median in totals and every group', async () => {
    await fc.assert(
      fc.property(anyRows, (rows) => {
        const { breakdowns, totals } = aggregateAwards(rows, DIMENSIONS);
        const figures = [totals, ...breakdowns.flatMap(({ groups }) => groups)];
        for (const figure of figures) {
          if (figure.median_award_amount === null) {
            expect(figure.award_amount_spread).toBeNull();
          } else {
            expect(figure.award_amount_spread).not.toBeNull();
            const { min, p25, p75, max } = figure.award_amount_spread!;
            expect(min).toBeLessThanOrEqual(p25);
            expect(p25).toBeLessThanOrEqual(figure.median_award_amount);
            expect(figure.median_award_amount).toBeLessThanOrEqual(p75);
            expect(p75).toBeLessThanOrEqual(max);
          }
        }
      }),
    );
  });
});
