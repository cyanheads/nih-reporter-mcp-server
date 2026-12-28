/**
 * @fileoverview What a call reports about its own inputs: filters it applied, counts it cut, codes it rewrote
 * or checked, and values nothing matched. Each schema is an enrichment field, and the function beside it renders its trailer.
 * @module mcp-server/tools/input-notes
 */

import { z } from '@cyanheads/mcp-ts-core';
import { allOf, anyOf, inline, integer } from './markdown-text.js';
import type { NamedOpportunity, SharedOpportunity } from './opportunity-numbers.js';
import type { NamedOrganization, SharedName } from './organization-names.js';
import type { OffFamilyProjectNums } from './project-filters.js';
import {
  ignoredOperators,
  possessivesIn,
  type TextOperator,
  textSyntaxHints,
} from './search-text.js';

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
            'normalized when the value was only rewritten or is a grant number with no grant on record, unlisted_confirmed when it is in no bundled table and RePORTER was found to hold awards under it.',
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
    'Organizations, opportunity numbers, grant or contract numbers, and investigator profile ids that no award in the set carries. Null when they were not checked, which takes every row of the set: a search whose first page holds all matches, or a finished analysis. With pi_profile_ids, an analysis also has to have read every row in one call, since rows kept on a canvas name no investigators.',
  );

/**
 * What to do about values that matched nothing, for a tool's `notice`. No text when every value matched.
 *
 * @param includesSubprojects - Whether the set can hold subprojects, which rules out one reason for a missing id.
 */
export function unmatchedNotice(
  items: NonNullable<z.infer<typeof unmatchedValuesSchema>>,
  { includesSubprojects }: { includesSubprojects: boolean },
): string[] {
  const isProfileId = ({ filter }: { filter: string }) => filter === 'pi_profile_ids';
  const values = items.filter((item) => !isProfileId(item)).map(({ value }) => `"${value}"`);
  const ids = [...new Set(items.filter(isProfileId).map(({ value }) => value))];
  const [who, theId] = ids.length === 1 ? ['the person', 'the id'] : ['these people', 'the ids'];
  const where = includesSubprojects ? '' : 'on subprojects or ';
  return [
    ...(values.length > 0
      ? [
          `Nothing in this set matches ${values.join(', ')}. Any other filter may have left its awards out. Otherwise check the spelling, and for an organization search one distinctive word of its name alone.`,
        ]
      : []),
    ...(ids.length > 0
      ? [
          `No award in this set names profile id ${anyOf.format(ids)}. RePORTER may name ${who} only ${where}outside any other filter, or may not hold ${theId}.`,
        ]
      : []),
  ];
}

/**
 * How many subprojects name the investigators asked for and are left out of the totals. No text when none do.
 *
 * @param count - Null when it isn't known.
 */
export function leftOutNotice(count: number | null, profileIds: readonly number[]): string[] {
  if (count === 0) return [];
  const opening = `Subprojects that name ${new Set(profileIds).size === 1 ? 'this investigator' : 'these investigators'} are not counted`;
  return [
    count === null
      ? `${opening}, and RePORTER didn't say how many there are.`
      : `${opening} (${countOfAwardYears(count)}), as in nihreporter_get_pi_portfolio. To list them, call nihreporter_search_projects with the same filters and include_subprojects true.`,
  ];
}

/** "1 award-year", or "1,205 award-years". */
export function countOfAwardYears(count: number): string {
  return `${integer.format(count)} award-year${count === 1 ? '' : 's'}`;
}

/** The most organizations one value has named. The rest are counted. */
const MAX_NAMED_ORGANIZATIONS = 10;

/** A name whose own comma would read as the end of it is quoted. */
function quoteIfSplit(name: string): string {
  return name.includes(',') ? `"${name}"` : name;
}

/** Formats up to `max` items with `allOf`, appending `"N more"` when truncated. */
function formatUpTo<T>(
  items: readonly T[],
  max: number,
  format: (item: T, index: number) => string,
): string {
  const shown = items.slice(0, max).map(format);
  const more = items.length - shown.length;
  return allOf.format(more > 0 ? [...shown, `${integer.format(more)} more`] : shown);
}

function listOrganizations(
  organizations: readonly NamedOrganization[],
  isWholeSet: boolean,
): string {
  return formatUpTo(organizations, MAX_NAMED_ORGANIZATIONS, ({ awardYears, name }, index) => {
    if (!isWholeSet) return quoteIfSplit(name);
    const count = index === 0 ? countOfAwardYears(awardYears) : integer.format(awardYears);
    return `${quoteIfSplit(name)} (${count})`;
  });
}

/**
 * Which organizations a value of `org_names` finds when it finds several, since a total adds them together. It
 * doesn't say that anything is wrong: the caller can have meant all of them.
 *
 * @param isWholeSet - Whether the names are those of every row. If not, their counts would describe one page.
 * @param seeAll - Where all the names are, for a list that is cut.
 */
export function sharedNamesNotice(
  shared: readonly SharedName[],
  { isWholeSet, seeAll }: { isWholeSet: boolean; seeAll: string },
): string[] {
  if (shared.length === 0) return [];
  const cut = shared.find(({ organizations }) => organizations.length > MAX_NAMED_ORGANIZATIONS);
  return [
    ...shared.flatMap((entry) => {
      const { exact, organizations, values } = entry;
      const quoted = allOf.format(values.map((value) => `"${value}"`));
      const subject = isWholeSet ? quoted : `On this page alone, ${quoted}`;
      const finds = values.length === 1 ? 'matches' : 'match the same';
      return [
        `${subject} ${finds} ${integer.format(organizations.length)} organizations: ${listOrganizations(organizations, isWholeSet)}.`,
        ...(entry === cut ? [seeAll] : []),
        ...exactNotice(values, exact),
      ];
    }),
    'To keep only some of them, send their full names in org_names with org_match "exact".',
  ];
}

/** Which of the organizations a value names in full. */
function exactNotice(values: readonly string[], exact: readonly string[]): string[] {
  if (exact.length === 0) return [];
  if (values.length === 1) return ['One of them has exactly that name.'];
  const quoted = allOf.format(exact.map((value) => `"${value}"`));
  return [
    exact.length === 1
      ? `One of them has exactly the name ${quoted}.`
      : `${exact.length} of them have exactly the names ${quoted}.`,
  ];
}

/** The most opportunity numbers one value has named. The rest are counted. */
const MAX_NAMED_OPPORTUNITIES = 10;

function listOpportunities(
  opportunities: readonly NamedOpportunity[],
  isWholeSet: boolean,
): string {
  return formatUpTo(opportunities, MAX_NAMED_OPPORTUNITIES, ({ awardYears, number }, index) => {
    if (!isWholeSet) return number;
    const count = index === 0 ? countOfAwardYears(awardYears) : integer.format(awardYears);
    return `${number} (${count})`;
  });
}

/**
 * Which opportunity numbers a value of `opportunity_numbers` matched when it matched more than one, or matched
 * a single number only as a substring or `*` wildcard.
 *
 * @param isWholeSet - Whether the numbers cover every row. If not, counts would describe one page only.
 * @param seeAll - Where all matched numbers can be read when the list is cut at ten.
 */
export function sharedOpportunitiesNotice(
  shared: readonly SharedOpportunity[],
  { isWholeSet, seeAll }: { isWholeSet: boolean; seeAll: string },
): string[] {
  if (shared.length === 0) return [];
  const cut = shared.find(({ opportunities }) => opportunities.length > MAX_NAMED_OPPORTUNITIES);
  return [
    ...shared.flatMap((entry) => {
      const { opportunities, values } = entry;
      const quoted = allOf.format(values.map((value) => `"${value}"`));
      const subject = isWholeSet ? quoted : `On this page alone, ${quoted}`;
      const sentence =
        opportunities.length === 1
          ? `${subject} ${values.length === 1 ? 'matches' : 'match'} ${listOpportunities(opportunities, isWholeSet)}.`
          : `${subject} ${values.length === 1 ? 'matches' : 'match the same'} ${integer.format(opportunities.length)} opportunity numbers: ${listOpportunities(opportunities, isWholeSet)}.`;
      return [sentence, ...(entry === cut ? [seeAll] : [])];
    }),
    'RePORTER matches opportunity_numbers as substrings with * wildcards; send full opportunity numbers to narrow the set.',
  ];
}

const MAX_OFF_FAMILY_EXAMPLES = 5;

/**
 * Notes when RePORTER's substring match on `project_nums` brought in award-years outside the requested contract
 * families (such as `GS-10F-0050L/HHSP233201500115G` for `HHSP233201500115G`). Rows are kept intact so totals,
 * paging offsets, and staged cohorts match RePORTER's counts.
 */
export function offFamilyProjectNumsNotice(
  offFamily: OffFamilyProjectNums | null,
  { isWholeSet }: { isWholeSet: boolean },
): string[] {
  if (!offFamily || offFamily.count === 0) return [];
  const scope = isWholeSet ? 'this set' : 'this page';
  const named =
    offFamily.examples.length > 0
      ? ` (${formatUpTo(offFamily.examples, MAX_OFF_FAMILY_EXAMPLES, (number) => `"${number}"`)})`
      : '';
  return [
    `RePORTER matches project_nums as substrings, so ${scope} also includes ${countOfAwardYears(offFamily.count)} outside the requested contract family${named}.`,
  ];
}

/**
 * How to find a name in both its forms, when `text` holds only the possessive: the source takes `Parkinson's` and
 * `Parkinson` for different words. No text when it holds neither, or the plain name too.
 */
export function possessiveNotice({
  text,
  text_operator,
}: {
  text?: string | undefined;
  text_operator: TextOperator;
}): string[] {
  const terms = text ? possessivesIn(text) : [];
  if (terms.length === 0) return [];
  const words = new Map(
    terms.flatMap((term) => term.words).map((word) => [word.toUpperCase(), word]),
  );
  const advice =
    text_operator === 'or'
      ? `To cover both forms of ${allOf.format(words.values())}, add ${allOf.format(terms.map(({ plain }) => plain))} to text.`
      : `To cover both forms, write ${allOf.format(terms.map(({ plain, typed }) => `(${typed} OR ${plain})`))} in text, with text_operator "advanced".`;
  return [
    `RePORTER takes a word with 's and the same word without it for two different ones, and text has only the first. ${advice}`,
  ];
}

/** Warns about ignored joining words, exclusion signs and wildcards without changing the query. */
export function textSyntaxNotice({
  text,
  text_operator = 'and',
}: {
  text?: string | undefined;
  text_operator?: TextOperator;
}): string[] {
  if (!text) return [];
  const { hasExclusionSign, hasWildcard } = textSyntaxHints(text);
  return [
    ...ignoredOperators(text, text_operator).map(
      (word) =>
        `"${word}" was not applied as an operator. To use it, write ${word.toUpperCase()} with text_operator "advanced".`,
    ),
    ...(hasExclusionSign
      ? [
          'RePORTER ignores a leading - or ! in text, so words after them are searched rather than excluded. To exclude a word or phrase, use NOT with text_operator "advanced" (such as cancer AND NOT breast).',
        ]
      : []),
    ...(hasWildcard
      ? [
          'RePORTER has no * or ? wildcards in text, and singular and plural are different words. To cover word forms, join them with OR (such as (immunotherapy OR immunotherapies) with text_operator "advanced", or list them with text_operator "or").',
        ]
      : []),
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
    `This set holds no award from ${anyOf.format(empty.map((year) => `FY${year}`))}. NIH assigns spending categories to its own awards only, from FY2008, after the year has closed, so an empty year can be missing data and not zero funding.`,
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
