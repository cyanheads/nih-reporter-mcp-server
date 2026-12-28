/**
 * @fileoverview The reference tool: the codes the filters take, and what a caller has to know about text
 * search, identifiers, amounts, and limits. Everything is bundled, so it answers while NIH doesn't.
 * @module mcp-server/tools/definitions/list-reference
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import type { ToolGates } from '@/config/server-config.js';
import * as activityCodes from '@/data/activity-codes.js';
import * as agencies from '@/data/agencies.js';
import * as awardTypes from '@/data/award-types.js';
import * as countries from '@/data/countries.js';
import * as departments from '@/data/departments.js';
import * as fundingMechanisms from '@/data/funding-mechanisms.js';
import * as ics from '@/data/ics.js';
import * as organizationTypes from '@/data/organization-types.js';
import * as spendingCategories from '@/data/spending-categories.js';
import * as usStates from '@/data/us-states.js';
import { MAX_CHECKED_VALUES } from '@/services/codes/code-resolver.js';
import { MAX_STAGED_ROWS } from '@/services/funding/funding-store.js';
import {
  MAX_PAGE_ROWS,
  PROJECT_WINDOW,
  PUBLICATION_WINDOW,
} from '@/services/reporter/reporter-service.js';
import { countInput } from '../count-input.js';
import { clampedSchema, renderClamped, renderNotice } from '../input-notes.js';
import { cell, inline, integer, table } from '../markdown-text.js';
import { optionalText } from '../optional-input.js';
import { stripAccents } from '../organization-names.js';

const NAME = 'nihreporter_list_reference';

const CODE_TOPICS = [
  'ics',
  'agencies',
  'activity_codes',
  'award_types',
  'funding_mechanisms',
  'spending_categories',
  'organization_types',
  'departments',
  'states',
  'countries',
] as const;
const TEXT_TOPICS = ['text_search', 'identifiers', 'amounts', 'limits'] as const;
const TOPICS = [...CODE_TOPICS, ...TEXT_TOPICS] as const;

type CodeTopic = (typeof CODE_TOPICS)[number];
type TextTopic = (typeof TEXT_TOPICS)[number];

interface Entry {
  code: string;
  details: string | null;
  name: string | null;
}

interface ListedEntry extends Entry {
  /** Other codes the filter finds this entry by. */
  aliases?: readonly string[];
}

interface CodeList {
  asOf: string;
  entries: readonly ListedEntry[];
  source: string;
}

/** The institute codes inside grant numbers, which a caller may know better than the abbreviation. */
function describeIc(codes: readonly ics.Ic[]): string {
  const agency = codes[0]?.agency;
  const accepted = codes.filter(({ principal }) => principal).map(({ code }) => code);
  const refused = codes.filter(({ principal }) => !principal).map(({ code }) => code);
  return [
    agency && `Agency: ${agency}.`,
    accepted.length > 0 && `Institute code: ${accepted.join(', ')}.`,
    refused.length > 0 && `Codes that can't be filtered on their own: ${refused.join(', ')}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** In every list, `code` is what the filter takes. */
const CODE_LISTS: Record<CodeTopic, CodeList> = {
  ics: {
    source: ics.SOURCE,
    asOf: ics.AS_OF,
    entries: [...ics.ICS_BY_ABBREVIATION].map(([abbreviation, codes]) => ({
      code: abbreviation,
      name: codes[0]?.name ?? null,
      details: describeIc(codes),
      aliases: codes.map(({ code }) => code),
    })),
  },
  agencies: {
    source: agencies.SOURCE,
    asOf: agencies.AS_OF,
    entries: agencies.AGENCIES.map(({ amounts, code, name }) => ({ code, name, details: amounts })),
  },
  activity_codes: {
    source: activityCodes.SOURCE,
    asOf: activityCodes.AS_OF,
    entries: activityCodes.ACTIVITY_CODES.map(({ category, code, listed, title }) => ({
      code,
      name: title,
      details: listed ? category : "Seen on awards, not on NIH's published list.",
    })),
  },
  award_types: {
    source: awardTypes.SOURCE,
    asOf: awardTypes.AS_OF,
    entries: awardTypes.AWARD_TYPES.map(({ code, name }) => ({
      code,
      name,
      details:
        code === '1' ? 'Intramural projects, such as ZIA and ZIC, carry it in every year.' : null,
    })),
  },
  funding_mechanisms: {
    source: fundingMechanisms.SOURCE,
    asOf: fundingMechanisms.AS_OF,
    entries: fundingMechanisms.FUNDING_MECHANISMS.map(({ code, name, rowText }) => ({
      code,
      name,
      details: rowText === null || rowText === name ? null : `Award rows read "${rowText}".`,
    })),
  },
  spending_categories: {
    source: spendingCategories.SOURCE,
    asOf: spendingCategories.AS_OF,
    entries: spendingCategories.SPENDING_CATEGORIES.map(({ id, name }) => ({
      code: String(id),
      name,
      details: null,
    })),
  },
  organization_types: {
    source: organizationTypes.SOURCE,
    asOf: organizationTypes.AS_OF,
    entries: [
      ...organizationTypes.ORGANIZATION_TYPE_CODES.map((type) => ({ ...type, details: null })),
      ...[...Map.groupBy(organizationTypes.ORGANIZATION_TYPES, ({ name }) => name)].map(
        ([name, types]) => {
          const codes = types.map(({ code }) => code).filter((code) => code !== null);
          return {
            code: name,
            name: null,
            details: codes.length > 0 ? `Filed under ${codes.join(', ')}.` : null,
          };
        },
      ),
    ],
  },
  departments: {
    source: departments.SOURCE,
    asOf: departments.AS_OF,
    entries: departments.DEPARTMENTS.map(({ name }) => ({ code: name, name: null, details: null })),
  },
  states: {
    source: usStates.SOURCE,
    asOf: usStates.AS_OF,
    entries: usStates.US_STATES.map(({ code, name }) => ({ code, name, details: null })),
  },
  countries: {
    source: countries.SOURCE,
    asOf: countries.AS_OF,
    entries: countries.COUNTRIES.map(({ aliases, code, details, name }) => ({
      code,
      name,
      details: details ?? null,
      ...(aliases && { aliases }),
    })),
  },
};

const TEXT_SOURCE = 'RePORTER API documentation, checked against the live API';
const TEXT_AS_OF = '2026-12-27';

/** Names the dataframe tools only where they exist. */
function buildTexts({ canvasEnabled, clampLimits }: ToolGates): Record<TextTopic, string> {
  return {
    text_search: `How nihreporter_search_projects and nihreporter_analyze_funding read \`text\`:

- **Where:** titles, abstracts, and the terms NIH indexes each award under. \`text_fields\` narrows that to \`title\`, \`abstract\`, or \`terms\`. Each is judged by itself: the words have to meet in one of them, and NOT rules a word out of that one only, so an award can still match on its title when its abstract holds the word.
- **\`text_operator: "and"\`**, the default: every word has to be there.
- **\`text_operator: "or"\`**: any one of the words is enough.
- **Joining words:** outside quotes, both modes ignore lowercase and mixed-case joining words. A notice flags ignored \`not\` in either mode and \`or\` under \`and\`. Use \`advanced\` to apply them.
- **\`text_operator: "advanced"\`**: AND, OR, NOT, and parentheses in \`text\` are operators, as in \`("base editing" OR "prime editing") AND NOT retina\`. AND goes before OR, and words side by side have AND between them. NOT follows a word, a phrase, or AND.
- **Phrases:** double quotes keep words together, as in \`"electronic health record"\`. A word with punctuation inside it, such as \`COVID-19\` or \`HIV/AIDS\`, is a phrase without them.
- **No wildcards or minus signs:** \`*\` and \`?\` are not wildcards, and a leading \`-\` or \`!\` does not exclude a word (use \`NOT\` with \`text_operator: "advanced"\`, as in \`cancer AND NOT breast\`). Singular and plural are different words: to cover both, join them with \`OR\`, as in \`(immunotherapy OR immunotherapies)\`.
- **Accents** have to match: \`Guillain-Barré\` misses about half of what \`Guillain-Barre\` finds, and a word without its accent misses awards that only write it with one. To cover both, join them with OR.
- **Apostrophes:** RePORTER takes a straight and a curly one inside a word for two spellings, so both are looked for, straight and curly, whichever is typed. A final \`'s\` makes another word: \`Parkinson's\` doesn't find \`Parkinson\`, and \`(Parkinson's OR Parkinson)\` with \`advanced\` finds both.
- **People and places:** \`text\` doesn't search names. Organizations go in \`org_names\`. Investigators go in \`pi_name\` on nihreporter_search_projects or nihreporter_get_pi_portfolio; nihreporter_analyze_funding takes \`pi_profile_ids\` and no name.
- **Too few hits:** try \`or\`, fewer words, or drop the narrowest other filter.`,

    identifiers: `How RePORTER names things:

- **Pasted numbers:** hyphens, nonbreaking hyphens, en dashes, em dashes and minus signs work inside grant and opportunity numbers. Use separate entries for multiple grants.
- **Core project number**, \`R01CA240638\`: activity code, institute code, and a six-digit serial number. It names one grant across all its years. The same serial number under another activity code (K99 then R00, or R01 then R37) is often the same grant.
- **Award number**, \`5R01CA240638-03\`: award type, core project number, support year, and sometimes a suffix such as \`S1\` for a supplement or \`A1\` for a resubmission. It names one award-year.
- **Grants in papers:** they are read as papers write them, such as \`NIH grant R01 CA-240638\`, \`P30 CA16042\` with a zero left out, \`RO1CA240638\` with a letter O, and \`CA240638\` without the activity code. Several grants can share a number of the last kind. nihreporter_get_project then lists them, and the \`project_nums\` filter names them in an error. The answer says which digits were filled in or letters corrected: a number that lost a digit can be another real grant.
- **\`appl_id\`**, \`10380906\`: RePORTER's own number for one award-year. Each subproject has one too.
- **\`subproject_id\`**: one part of a multi-project center. It shares the center's award number and fiscal year.
- **Base contract number**, \`HHSN272201400008C\`, \`75N93019C00051\`, or \`N01HC95160\`: names a contract across all its modifications and fiscal years in nihreporter_get_project and in the \`project_nums\` filter. An \`HHSN\` prefix is dropped so one lookup finds both prefixed and unprefixed rows (\`HHSP\` is kept); a 5-digit \`N\` number (\`N01HC95160\`) also checks its 6-digit zero-filled form (\`N01HC095160\`) for pre-FY2007 award-years and linked articles.
- **Contract number**, \`75N93020D00005-P00005-759302000001-3\`: a full modification, task order, or non-family number such as \`233-03-0034-10\`, matched whole in nihreporter_get_project and not accepted in \`project_nums\`. An older one numbered like a grant, \`N01HC095159\`, is read as a grant everywhere. A modification line can cover only part of a task order.
- **\`profile_id\`**: one investigator account. A person who has held several accounts can have several.
- **Study section code**, \`CIDH\`: the bracketed code that ends a study section's name. Special emphasis panels share one code per institute, such as \`ZRG1\`.
- **Opportunity number**, \`PA-20-185\` or \`RFA-CA-21-001\`: the funding announcement an application answered.
- **PMID**: a PubMed article. nihreporter_get_publication_links follows it to grants, and grants to it.`,

    amounts: `How to read award amounts:

- **One fiscal year:** an amount is the total awarded for one fiscal year, in nominal US dollars. The direct and indirect costs on a record don't add up to it on every award. FY2024 runs from October 1, 2023 to September 30, 2024.
- **Multi-year awards:** some awards are paid for several years at once, and the whole sum is booked in one fiscal year. Where \`is_multiyear\` is true, the amount covers all of \`budget_start\` to \`budget_end\`. Null there means RePORTER doesn't say, as before FY2010. Totals give these awards' part in \`multiyear_award_amount\`: set it apart before comparing years. Set \`multiyear_only\` to true in search or analysis to select flagged awards. The budget dates alone cannot establish the flag.
- **Null is not zero:** it means NIH published no amount. HRSA, SAMHSA, and VA awards never carry one, and part of the awards of the early years don't either.
- **Subprojects:** their money is already inside the parent award's amount, so adding both counts it twice. nihreporter_analyze_funding counts each dollar once.
- **Supplements:** separate awards, and they do add to a project's total.
- **Several institutes:** an amount is the whole award. The \`administering_ic\` breakdown gives all of it to the institute that runs the award, and \`funding_ic\` gives each institute what it paid.
- **Several investigators:** RePORTER publishes no share per person, so an investigator's total is the full amount of every award that names them. For a group, send their ids to nihreporter_analyze_funding in \`pi_profile_ids\`: it counts each award once, however many of them it names.
- **Active awards:** their amount is money already awarded for a period that hasn't ended, not what is left to spend.
- **Placeholders:** a few awards are published at $1 and are counted as published.
- **Spread:** totals and breakdown groups include \`award_amount_spread\` (\`min\`, \`p25\`, \`p75\`, \`max\`) beside \`median_award_amount\`, using the same linear interpolation as DuckDB's \`quantile_cont\`. Prefer the quartiles (\`p25\`–\`p75\`) over \`min\` alone because of $1 placeholder awards.
- **Terminated or shortened awards:** RePORTER carries no mark for whether an award was terminated or why. A \`project_end\` earlier than a prior award-year planned can also mean a transfer to another institution, an early renewal, or a relinquished grant, and \`award_amount\` can remain as first awarded.`,

    limits: `What bounds a call:

- **Pace:** NIH allows about one request a second, and everyone using this server shares one queue. Answers are kept for an hour, so repeating a call is cheap.
- **Search:** up to ${integer.format(MAX_PAGE_ROWS)} rows a page, and only the first ${integer.format(PROJECT_WINDOW)} rows of a search can be reached.
- **Totals:** ${
      canvasEnabled
        ? `nihreporter_analyze_funding totals up to ${integer.format(PROJECT_WINDOW)} rows for one set of filters. A call that runs out of time before every row is read returns a \`canvas_id\` to continue with. Split a larger set by fiscal year or agency on one canvas.`
        : `nihreporter_analyze_funding totals up to ${integer.format(PROJECT_WINDOW)} rows. Narrow a larger set by fiscal year or agency, and report each result separately.`
    }${
      canvasEnabled
        ? `\n- **Staged rows:** a canvas holds up to ${integer.format(MAX_STAGED_ROWS)} award-years. List its tables with nihreporter_dataframe_describe and query them with nihreporter_dataframe_query.`
        : ''
    }
- **Publication links:** the newest ${integer.format(PUBLICATION_WINDOW)} of a grant.
- **Codes in no table here:** each is looked up at RePORTER first, at most ${MAX_CHECKED_VALUES} a call, study sections included.
- **Counts such as \`limit\`:** ${
      clampLimits
        ? 'one above its cap is served at the cap and reported in `clamped`.'
        : 'one above its cap is rejected.'
    }
- **Coverage:** awards since FY1985 from NIH, CDC, FDA, AHRQ, ACF, HRSA, SAMHSA, and VA. NIH refreshes the data weekly.`,
  };
}

/** Text as the filter compares it: any case, with accents and punctuation ignored. */
function fold(text: string): string {
  return stripAccents(text)
    .toUpperCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '');
}

function matches({ aliases = [], code, name }: ListedEntry, words: readonly string[]): boolean {
  const text = fold([code, name, ...aliases].join(' '));
  return words.length > 0 && words.every((word) => text.includes(word));
}

const limitInput = countInput({
  name: 'limit',
  default: 50,
  cap: 500,
  description: 'Entries to return. Text topics have none.',
});

function renderEntries(entries: readonly Entry[]): string[] {
  const columns = [
    { heading: 'Code', read: ({ code }: Entry) => code },
    { heading: 'Name', read: ({ name }: Entry) => name },
    { heading: 'Details', read: ({ details }: Entry) => details },
  ].filter(({ read }) => entries.some((entry) => read(entry) !== null));
  return table(
    columns.map(({ heading }) => heading),
    // A gap in a bundled table is the table's answer, so it doesn't read "not reported" as a gap in an award does.
    entries.map((entry) => columns.map(({ read }) => cell(read(entry) ?? 'none'))),
  );
}

export function buildListReferenceTool(gates: ToolGates) {
  const texts = buildTexts(gates);
  const isTextTopic = (topic: (typeof TOPICS)[number]): topic is TextTopic => topic in texts;

  return tool(NAME, {
    description:
      'Decode NIH RePORTER codes and look up search syntax, identifier formats, amount rules, and limits. Answers from bundled tables without calling NIH.',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },

    input: z.object({
      topic: z
        .enum(TOPICS)
        .describe(
          `What to look up. ics (institutes and centers) and agencies (whole agencies) list values for the agencies filter, states for org_states, and countries for org_countries. activity_codes, award_types, funding_mechanisms, spending_categories, organization_types, and departments list values for the filter of the same name. ${TEXT_TOPICS.join(', ')} explain how to use the other tools.`,
        ),
      filter: optionalText(
        'Words to find in a code, name or alias, ignoring case, accents and punctuation. All must match. If a dashed name finds nothing, try its words separately. Include a letter or digit. Text topics ignore this filter.',
      ),
      limit: limitInput.schema(gates),
      offset: z
        .number()
        .int()
        .min(0)
        .default(0)
        .describe('Entries to skip. Pass the next_offset of the previous page.'),
    }),

    output: z.object({
      topic: z.enum(TOPICS).describe('Topic looked up.'),
      entries: z
        .array(
          z
            .object({
              code: z.string().describe('What the filter takes.'),
              name: z
                .string()
                .nullable()
                .describe(
                  'What the code stands for, or null when it is a name already or has none.',
                ),
              details: z
                .string()
                .nullable()
                .describe('Anything else worth knowing about it, or null.'),
            })
            .describe('One code.'),
        )
        .describe('Codes on this page. Empty for a text topic.'),
      text: z.string().nullable().describe('Markdown text of a text topic. Null for a code topic.'),
      total: z.number().int().describe('Entries that match, on all pages.'),
      next_offset: z
        .number()
        .int()
        .nullable()
        .describe('Offset of the next page, or null when this is the last.'),
      source: z.string().describe('Where the information comes from.'),
      as_of: z.string().describe('Date it was collected, as YYYY-MM-DD.'),
    }),

    enrichment: {
      clamped: clampedSchema,
      notice: z.string().optional().describe('What to try when the page is empty.'),
    },
    enrichmentTrailer: {
      clamped: { render: renderClamped },
      notice: { render: renderNotice },
    },

    errors: [
      {
        reason: 'invalid_filter',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'A nonblank filter on a code topic has no searchable letter or digit.',
        recovery: 'Include a letter or digit in filter, or omit filter to list the whole topic.',
      },
    ],

    handler({ filter, limit: requested, offset, topic }, ctx) {
      const { clamped, value: limit } = limitInput.apply(requested, ctx, NAME);
      ctx.enrich({ clamped });

      if (isTextTopic(topic)) {
        return {
          topic,
          entries: [],
          text: texts[topic],
          total: 0,
          next_offset: null,
          source: TEXT_SOURCE,
          as_of: TEXT_AS_OF,
        };
      }

      const { asOf, entries, source } = CODE_LISTS[topic];
      let matching = entries;
      if (filter !== undefined) {
        const words = fold(filter).split(/\s+/).filter(Boolean);
        if (!words.length) throw ctx.fail('invalid_filter', 'The filter has no searchable words.');
        matching = entries.filter((entry) => matches(entry, words));
        if (!matching.length) {
          // Keep compact codes intact. Splitting R-X would match unrelated names containing both letters.
          const plain = stripAccents(filter);
          const spaced = plain.replace(/(?<=\p{L}{2})\p{Dash_Punctuation}(?=\p{L}{2})/gu, ' ');
          if (spaced !== plain) {
            const parts = fold(spaced).split(/\s+/).filter(Boolean);
            matching = entries.filter((entry) => matches(entry, parts));
          }
        }
      }
      const total = matching.length;
      if (total === 0) {
        ctx.enrich.notice(
          `No entry under ${topic} matches "${filter}". Try fewer words, or another topic: ${TOPICS.join(', ')}.`,
        );
      } else if (offset >= total) {
        ctx.enrich.notice(`Offset ${offset} is past the last of ${total} entries.`);
      }
      return {
        topic,
        entries: matching
          .slice(offset, offset + limit)
          .map(({ code, details, name }) => ({ code, name, details })),
        text: null,
        total,
        next_offset: offset + limit < total ? offset + limit : null,
        source,
        as_of: asOf,
      };
    },

    format: ({ as_of, entries, next_offset, source, text, topic, total }) => [
      {
        type: 'text',
        text: [
          `## ${inline(topic)}`,
          '',
          ...(text === null ? [] : [text, '']),
          ...renderEntries(entries),
          text === null
            ? `**Entries:** ${entries.length} of ${total}. **Next offset:** ${next_offset ?? 'none'}.`
            : `**Entries:** ${total}, since this topic is text. **Next offset:** ${next_offset ?? 'none'}.`,
          `**Source:** ${inline(source)}, as of ${inline(as_of)}.`,
        ].join('\n'),
      },
    ],
  });
}
