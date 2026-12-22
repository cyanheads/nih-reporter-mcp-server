/**
 * @fileoverview What a call reports about its own inputs: filters it applied, counts it cut, codes it rewrote
 * or checked, and values nothing matched. Each schema is an enrichment field, and the function beside it renders its trailer.
 * @module mcp-server/tools/input-notes
 */

import { z } from '@cyanheads/mcp-ts-core';
import { inline } from './markdown-text.js';

export const appliedFiltersSchema = z
  .array(
    z
      .object({
        filter: z.string().describe('Name of the filter.'),
        values: z.array(z.string().describe('One value.')).describe('Values it was applied with.'),
      })
      .describe('One filter that shaped the result.'),
  )
  .describe('Every filter in effect, with codes as sent to RePORTER and defaults filled in.');

export const clampedSchema = z
  .array(
    z
      .object({
        input: z.string().describe('Name of the input.'),
        requested: z.number().describe('Count asked for.'),
        applied: z.number().int().describe('Count served, which is the most this input allows.'),
      })
      .describe('One count that was cut.'),
  )
  .describe('Counts above their cap, served at the cap. Empty when none was.');

export const codeResolutionSchema = z
  .array(
    z
      .object({
        input: z.string().describe('Name of the filter.'),
        value: z.string().describe('Value as given.'),
        sent_as: z.string().describe('Value sent to RePORTER.'),
        status: z
          .enum(['normalized', 'unlisted_confirmed'])
          .describe(
            'normalized when the value was only rewritten, unlisted_confirmed when it is in no bundled table and RePORTER was found to hold awards under it.',
          ),
        note: z
          .string()
          .nullable()
          .describe('What the change means, or null when the other fields say it all.'),
      })
      .describe('One value that was rewritten or checked.'),
  )
  .describe('Filter values that were rewritten or checked with RePORTER. Empty when none was.');

export const unmatchedValuesSchema = z
  .array(
    z
      .object({
        filter: z.string().describe('Name of the filter.'),
        value: z.string().describe('Value that matched nothing.'),
      })
      .describe('One value that no award in the set carries.'),
  )
  .nullable()
  .describe(
    'Organizations, countries, opportunity numbers, and grant numbers that no award in the set carries. Null when they were not checked, which takes every row of the set: a search whose first page holds all matches, or a finished analysis.',
  );

const eitherOf = new Intl.ListFormat('en-US', { type: 'disjunction' });

/** What to do about values that matched nothing, for a tool's `notice`. No text when every value matched. */
export function unmatchedNotice(items: readonly { value: string }[]): string[] {
  if (items.length === 0) return [];
  const values = items.map(({ value }) => `"${value}"`).join(', ');
  return [
    `Nothing in this set matches ${values}. Check the spelling, or search one distinctive word alone.`,
  ];
}

/**
 * What a requested year without any award can mean when spending categories are among the filters. Another
 * filter can empty a year too, so it doesn't claim that the categories are what is missing.
 *
 * @param held - Fiscal year of each row in the whole set.
 */
export function emptyYearsNotice(
  filters: { fiscal_years?: number[] | undefined; spending_categories?: unknown[] | undefined },
  held: readonly number[],
): string[] {
  const empty = filters.spending_categories?.length
    ? [...new Set(filters.fiscal_years)].filter((year) => !held.includes(year))
    : [];
  if (empty.length === 0) return [];
  return [
    `This set holds no award from ${eitherOf.format(empty.map((year) => `FY${year}`))}. NIH assigns spending categories to its own awards only, from FY2008, after the year has closed, so an empty year can be missing data and not zero funding.`,
  ];
}

/** A labelled list, or the label with `none` after it. */
function renderList(label: string, items: readonly string[], none: string): string {
  if (items.length === 0) return `**${label}:** ${none}`;
  return [`**${label}:**`, ...items.map((item) => `- ${item}`)].join('\n');
}

export function renderAppliedFilters(items: z.infer<typeof appliedFiltersSchema>): string {
  return renderList(
    'Filters applied',
    items.map(({ filter, values }) => `${inline(filter)}: ${values.map(inline).join('; ')}`),
    'none',
  );
}

export function renderNotice(notice: string): string {
  return `> ${inline(notice)}`;
}

export function renderClamped(items: z.infer<typeof clampedSchema>): string {
  return renderList(
    'Counts served at their cap',
    items.map(
      ({ applied, input, requested }) =>
        `${inline(input)}: ${requested} requested, ${applied} applied`,
    ),
    'none',
  );
}

export function renderCodeResolution(items: z.infer<typeof codeResolutionSchema>): string {
  return renderList(
    'Codes rewritten or checked',
    items.map(({ input, note, sent_as, status, value }) => {
      const change = `${inline(input)}: "${inline(value)}" sent as "${inline(sent_as)}" (${inline(status)})`;
      return note === null ? change : `${change}. ${inline(note)}`;
    }),
    'none',
  );
}

export function renderUnmatchedValues(items: z.infer<typeof unmatchedValuesSchema>): string {
  return renderList(
    'Values found on no award in the set',
    (items ?? []).map(({ filter, value }) => `${inline(filter)}: "${inline(value)}"`),
    items === null ? 'not checked' : 'none',
  );
}
