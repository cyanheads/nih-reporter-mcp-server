/**
 * @fileoverview The two notices that searches and analyses share: values nothing matched, and years without an
 * award where spending categories are among the filters.
 * @module tests/mcp-server/tools/input-notes-notices.test
 */

import { describe, expect, it } from 'vitest';
import { emptyYearsNotice, unmatchedNotice } from '@/mcp-server/tools/input-notes.js';

describe('unmatchedNotice', () => {
  it('has nothing to say when every value matched', () => {
    expect(unmatchedNotice([])).toEqual([]);
  });

  it.each([
    { name: 'one value', values: ['ST JUDE'], listed: '"ST JUDE"' },
    { name: 'two values', values: ['ST JUDE', 'CANADIA'], listed: '"ST JUDE", "CANADIA"' },
    {
      name: 'a value with quotes and commas of its own',
      values: ['SMITH, "JR", & CO'],
      listed: '"SMITH, "JR", & CO"',
    },
  ])('names $name', ({ listed, values }) => {
    expect(unmatchedNotice(values.map((value) => ({ value })))).toEqual([
      `Nothing in this set matches ${listed}. Check the spelling, or search one distinctive word alone.`,
    ]);
  });
});

describe('emptyYearsNotice', () => {
  const says = (years: string) => [
    `This set holds no award from ${years}. NIH assigns spending categories to its own awards only, from FY2008, after the year has closed, so an empty year can be missing data and not zero funding.`,
  ];
  const categories = { spending_categories: ['132'] };

  it.each([
    { name: 'one year', asked: [2023, 2024], held: [2024], named: 'FY2023' },
    { name: 'two years', asked: [2022, 2023, 2024], held: [2024, 2024], named: 'FY2022 or FY2023' },
    {
      name: 'three years',
      asked: [2007, 2006, 2005],
      held: [],
      named: 'FY2007, FY2006, or FY2005',
    },
    { name: 'a year asked for twice once', asked: [2023, 2023], held: [], named: 'FY2023' },
  ])('names $name', ({ asked, held, named }) => {
    expect(emptyYearsNotice({ ...categories, fiscal_years: asked }, held)).toEqual(says(named));
  });

  it.each([
    { name: 'every year asked for has an award', filters: { ...categories, fiscal_years: [2024] } },
    { name: 'no year was asked for', filters: categories },
    { name: 'the list of years is empty', filters: { ...categories, fiscal_years: [] } },
    { name: 'no category was asked for', filters: { fiscal_years: [2023] } },
    {
      name: 'the list of categories is empty',
      filters: { fiscal_years: [2023], spending_categories: [] },
    },
  ])('has nothing to say when $name', ({ filters }) => {
    expect(emptyYearsNotice(filters, [2024])).toEqual([]);
  });
});
