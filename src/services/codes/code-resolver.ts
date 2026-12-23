/**
 * @fileoverview Turns the codes and names a caller gives into the values NIH RePORTER takes. The source drops
 * a value it doesn't know without a word, and no published table is complete, so a value found in no table is
 * looked up at the source: one that has awards is used and reported, and one that has none is refused. A grant
 * number without its activity code is looked up too, since several grants can share it.
 * @module services/codes/code-resolver
 */

import type { z } from '@cyanheads/mcp-ts-core';
import { McpError, validationError } from '@cyanheads/mcp-ts-core/errors';
import { ACTIVITY_CODES } from '@/data/activity-codes.js';
import { AGENCIES, AGENCY_BY_CODE } from '@/data/agencies.js';
import { AWARD_TYPES } from '@/data/award-types.js';
import { DEPARTMENTS } from '@/data/departments.js';
import { FUNDING_MECHANISMS } from '@/data/funding-mechanisms.js';
import { IC_BY_CODE, ICS, ICS_BY_ABBREVIATION } from '@/data/ics.js';
import { ORGANIZATION_TYPES } from '@/data/organization-types.js';
import {
  RETIRED_SPENDING_CATEGORIES,
  SPENDING_CATEGORIES,
  SPENDING_CATEGORY_BY_ID,
} from '@/data/spending-categories.js';
import { US_STATES } from '@/data/us-states.js';
import type { codeResolutionSchema } from '@/mcp-server/tools/input-notes.js';
import { anyOf } from '@/mcp-server/tools/markdown-text.js';
import {
  NO_FILTERS,
  type ProjectFilters,
  readGrantNumbers,
  toCriteria,
} from '@/mcp-server/tools/project-filters.js';
import type { CallBudget } from '@/services/reporter/call-budget.js';
import { getReporterService } from '@/services/reporter/reporter-service.js';
import { findGrants } from './find-grants.js';

/** The most values one call may look up at the source, since each costs a paced request. */
export const MAX_CHECKED_VALUES = 5;

/** The source reads a spending category id into 16 bits. */
const MAX_CATEGORY_ID = 32_767;

const MAX_SUGGESTIONS = 5;

/** One value that was rewritten or looked up. */
export type CodeResolution = z.infer<typeof codeResolutionSchema>[number];

/** A table entry offered in place of a value that was refused. */
interface Suggestion {
  code: string;
  name: string | null;
}

/** What a value turns out to be before the source is asked. */
type Reading =
  | { kind: 'ambiguous'; parent: string }
  | { kind: 'listed' | 'unlisted'; note?: string; sentAs: string }
  | { kind: 'unknown'; suggestions?: readonly Suggestion[]; why: string };

interface CodeTable {
  entries: readonly Suggestion[];
  read(value: string): Reading;
  /** Where `nihreporter_list_reference` lists the codes. Null when no table exists. */
  topic: string | null;
}

/** A value as the tables are searched: any case and spacing. */
function fold(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toUpperCase();
}

/** Institutes are written with and without their commas, even on award rows. */
function foldName(name: string): string {
  return fold(name.replace(/[^\p{L}\p{N}\s]/gu, ''));
}

/** Codes in use that the filter doesn't take. `SAMSHA` is how award rows themselves spell it. */
const AGENCY_ALIASES: ReadonlyMap<string, string> = new Map([
  ['CDC', 'ALLCDC'],
  ['SAMSHA', 'SAMHSA'],
]);

const AGENCY_BY_NAME: ReadonlyMap<string, string> = new Map([
  ...ICS.flatMap(({ abbreviation, name }) =>
    name === null ? [] : [[foldName(name), abbreviation] as const],
  ),
  ...AGENCIES.map(({ code, name }) => [foldName(name), code] as const),
]);

function readAgency(value: string): Reading {
  const code = fold(value);
  if (AGENCY_BY_CODE.has(code) || ICS_BY_ABBREVIATION.has(code)) {
    return { kind: 'listed', sentAs: code };
  }
  const ic = IC_BY_CODE.get(code);
  if (ic) {
    return ic.principal
      ? {
          kind: 'listed',
          sentAs: ic.abbreviation,
          note: `${code} is the code for ${ic.abbreviation} inside grant numbers.`,
        }
      : { kind: 'ambiguous', parent: ic.abbreviation };
  }
  const known = AGENCY_ALIASES.get(code) ?? AGENCY_BY_NAME.get(foldName(value));
  return known ? { kind: 'listed', sentAs: known } : { kind: 'unlisted', sentAs: code };
}

/** Reads a value by a table's spellings, each paired with what is sent for it. */
function readFrom(
  spellings: readonly (readonly [spelling: string, sentAs: string])[],
): CodeTable['read'] {
  const known = new Map(spellings.map(([spelling, sentAs]) => [fold(spelling), sentAs]));
  return (value) => {
    const sentAs = known.get(fold(value));
    return sentAs === undefined
      ? { kind: 'unlisted', sentAs: fold(value) }
      : { kind: 'listed', sentAs };
  };
}

const CATEGORY_ID_BY_NAME: ReadonlyMap<string, number> = new Map(
  SPENDING_CATEGORIES.map(({ id, name }) => [fold(name), id]),
);

function readSpendingCategory(value: string): Reading {
  if (!/^\d+$/.test(value)) {
    const id = CATEGORY_ID_BY_NAME.get(fold(value));
    return id === undefined
      ? { kind: 'unknown', why: 'is not the name of a spending category' }
      : { kind: 'listed', sentAs: String(id) };
  }
  const id = Number(value);
  const successor = SPENDING_CATEGORY_BY_ID.get(RETIRED_SPENDING_CATEGORIES.get(id) ?? id);
  if (successor && successor.id !== id) {
    return {
      kind: 'unknown',
      why: `was retired, and ${successor.id} now carries its category`,
      suggestions: [{ code: String(successor.id), name: successor.name }],
    };
  }
  if (id < 1 || id > MAX_CATEGORY_ID) {
    return { kind: 'unknown', why: `is outside the ids RePORTER uses (1 to ${MAX_CATEGORY_ID})` };
  }
  return { kind: successor ? 'listed' : 'unlisted', sentAs: String(id) };
}

/** The same start on a panel number with no bracket, such as `ZCA1-SRB-K(O2)` or `ZRG1 MCST-M (81)`. */
const PANEL_CODE = /^(Z[A-Z]{2}\d(?= )|[A-Z0-9]+(?=[-(]\S*$))/;

/**
 * What the bracket that ends a study section's name starts with: `[ZRG1-EMNR-W(10)B]` is `ZRG1`. The bracket is
 * found first, which keeps the cost in line with the length.
 */
function bracketedCode(text: string): string | undefined {
  const open = text.lastIndexOf('[');
  if (open < 0 || !text.endsWith(']')) return;
  return /^[A-Z0-9]+/.exec(text.slice(open + 1))?.[0];
}

function readStudySection(value: string): Reading {
  const text = fold(value);
  const code = bracketedCode(text) ?? PANEL_CODE.exec(text)?.[1] ?? text;
  return { kind: 'unlisted', sentAs: code };
}

const TABLES = {
  agencies: {
    topic: 'ics',
    entries: [
      ...AGENCIES,
      ...[...ICS_BY_ABBREVIATION]
        .filter(([code]) => !AGENCY_BY_CODE.has(code))
        .map(([code, [ic]]) => ({ code, name: ic?.name ?? null })),
    ],
    read: readAgency,
  },
  activity_codes: {
    topic: 'activity_codes',
    entries: ACTIVITY_CODES.map(({ code, title }) => ({ code, name: title })),
    read: readFrom(ACTIVITY_CODES.map(({ code }) => [code, code])),
  },
  award_types: {
    topic: 'award_types',
    entries: AWARD_TYPES,
    read: readFrom(AWARD_TYPES.map(({ code }) => [code, code])),
  },
  funding_mechanisms: {
    topic: 'funding_mechanisms',
    entries: FUNDING_MECHANISMS,
    read: readFrom(
      FUNDING_MECHANISMS.flatMap(({ code, name, rowText }) => [
        [code, code],
        [name, code],
        [rowText ?? name, code],
      ]),
    ),
  },
  spending_categories: {
    topic: 'spending_categories',
    entries: SPENDING_CATEGORIES.map(({ id, name }) => ({ code: String(id), name })),
    read: readSpendingCategory,
  },
  study_sections: { topic: null, entries: [], read: readStudySection },
  org_states: {
    topic: 'states',
    entries: US_STATES,
    read: readFrom(
      US_STATES.flatMap(({ code, name }) => [
        [code, code],
        [name, code],
      ]),
    ),
  },
  organization_types: {
    topic: 'organization_types',
    entries: [...new Set(ORGANIZATION_TYPES.map(({ name }) => name))].map((name) => ({
      code: name,
      name: null,
    })),
    read: readFrom(
      ORGANIZATION_TYPES.flatMap(({ code, name }) => [
        [name, name],
        [code ?? name, code ?? name],
      ]),
    ),
  },
  departments: {
    topic: 'departments',
    entries: DEPARTMENTS.map(({ name }) => ({ code: name, name: null })),
    read: readFrom(DEPARTMENTS.map(({ name }) => [name, name])),
  },
} as const satisfies Record<string, CodeTable>;

type CodedFilter = keyof typeof TABLES;

/** One given value and what it is sent as. */
type ReadableValue = Extract<Reading, { sentAs: string }> & { filter: CodedFilter; value: string };

/** A value RePORTER has nothing under, and why this server says so. */
interface Rejection {
  filter: CodedFilter;
  /** Offered instead of what the table suggests. */
  suggestions?: readonly Suggestion[];
  value: string;
  why: string;
}

/** How many characters two texts open with alike. */
function sharedStart(a: string, b: string): number {
  let length = 0;
  while (length < a.length && a[length] === b[length]) length++;
  return length;
}

/**
 * Entries that share the value's first two characters or whose name contains it. Names that contain it come
 * first, then the longest shared start, then the nearest length. A numeric code has no letters to share, so
 * its name stands in for it.
 */
function suggest(value: string, entries: readonly Suggestion[]): Suggestion[] {
  const wanted = fold(value);
  return entries
    .map(({ code, name }) => {
      const foldedName = fold(name ?? '');
      const label = /^\d+$/.test(code) ? foldedName : fold(code);
      return {
        entry: { code, name },
        isInName: foldedName.includes(wanted),
        lengthGap: Math.abs(label.length - wanted.length),
        shared: sharedStart(label, wanted),
      };
    })
    .filter(({ isInName, shared }) => isInName || shared >= Math.min(2, wanted.length))
    .sort(
      (a, b) =>
        Number(b.isInName) - Number(a.isInName) || b.shared - a.shared || a.lengthGap - b.lengthGap,
    )
    .slice(0, MAX_SUGGESTIONS)
    .map(({ entry }) => entry);
}

function describeSuggestion({ code, name }: Suggestion): string {
  return name === null ? code : `${code} (${name})`;
}

function unknownCode(rejections: readonly Rejection[]): McpError {
  const rejected = rejections.map(({ filter, suggestions, value, why }) => {
    const { entries, topic } = TABLES[filter];
    return {
      input: filter,
      value,
      why,
      topic,
      suggestions: suggestions ?? suggest(value, entries),
    };
  });
  const sentences = rejected.map(({ input, suggestions, topic, value, why }) => {
    const similar = suggestions.length
      ? ` Similar: ${suggestions.map(describeSuggestion).join('; ')}.`
      : '';
    const source = topic
      ? ` Topic: ${topic}.`
      : ' Copy the code from study_section on a nihreporter_search_projects row.';
    return `${input} "${value}" ${why}.${similar}${source}`;
  });
  return validationError(sentences.join(' '), { reason: 'unknown_code', rejected });
}

function ambiguousCode(values: readonly { parent: string; value: string }[]): McpError {
  const sentences = values.map(({ parent, value }) => {
    const siblings = (ICS_BY_ABBREVIATION.get(parent) ?? []).map(({ code }) => code).join(', ');
    return `agencies "${value}" is one of several codes under ${parent} (${siblings}), and RePORTER filters only by ${parent} as a whole.`;
  });
  return validationError(sentences.join(' '), {
    reason: 'ambiguous_code',
    ambiguous: values.map(({ parent, value }) => ({ input: 'agencies', value, parent })),
  });
}

function tooManyUnlisted(values: readonly { filter: CodedFilter; value: string }[]): McpError {
  const list = values.map(({ filter, value }) => `${filter} "${value}"`).join(', ');
  return validationError(
    `${values.length} values have to be looked up at RePORTER one by one, and a call may look up ${MAX_CHECKED_VALUES}: ${list}.`,
    {
      reason: 'too_many_unlisted_codes',
      limit: MAX_CHECKED_VALUES,
      unlisted: values.map(({ filter, value }) => ({ input: filter, value })),
    },
  );
}

function ambiguousIdentifier(
  values: readonly { grants: readonly string[]; note: string | undefined; value: string }[],
): McpError {
  const sentences = values.map(({ grants, note, value }) =>
    [
      `project_nums "${value}" could be any of ${grants.length} grants: ${anyOf.format(grants)}.`,
      note,
    ]
      .filter(Boolean)
      .join(' '),
  );
  return validationError(sentences.join(' '), {
    reason: 'ambiguous_identifier',
    ambiguous: values.map(({ grants, value }) => ({ input: 'project_nums', value, grants })),
  });
}

/**
 * Settles what is sent for each grant number. One without its activity code is sent as the grant found under it,
 * or as it is when there is none: it matches nothing, and dropping it could leave a search with no filter.
 *
 * @throws {McpError} `ambiguous_identifier` naming every number that several grants share, or whatever the
 *   service throws when the lookup fails.
 */
async function resolveGrantNumbers(
  given: ReturnType<typeof readGrantNumbers>,
  call: CallBudget,
): Promise<CodeResolution[]> {
  const found = await findGrants(
    given.flatMap(({ grant }) => (grant.kind === 'short' ? grant.number : [])),
    call,
  );
  const read = given.map(({ grant, value }) => {
    const { note, projectNum, type } = grant;
    /** A type digit means one award, even where the year that would say which is missing. */
    const namesOneAward = projectNum !== null || type !== null;
    return grant.kind === 'short'
      ? {
          grants: found.get(grant.number) ?? [],
          isShort: true,
          namesOneAward,
          note,
          number: grant.number,
          value,
        }
      : { grants: [grant.core], isShort: false, namesOneAward, note, number: grant.core, value };
  });
  const shared = read.filter(({ grants }) => grants.length > 1);
  if (shared.length > 0) throw ambiguousIdentifier(shared);

  return read.map(({ grants: [core], isShort, namesOneAward, note, number, value }) => {
    const notes = [
      isShort && `RePORTER holds ${core ? 'one' : 'no'} grant under ${number}.`,
      note,
      core && namesOneAward && 'Covers every year of the grant.',
    ].filter(Boolean);
    return {
      input: 'project_nums',
      value,
      sent_as: core ?? number,
      status: isShort && core ? 'unlisted_confirmed' : 'normalized',
      note: notes.join(' ') || null,
    };
  });
}

/** Asks the source for one award under a value alone, in any year. A value it answers with a 400 has none. */
async function hasAwards(
  filter: CodedFilter,
  sentAs: string,
  { agency_role }: ProjectFilters,
  call: CallBudget,
): Promise<boolean> {
  const criteria = toCriteria({
    ...NO_FILTERS,
    [filter]: [sentAs],
    ...(filter === 'agencies' && { agency_role }),
  });
  try {
    const page = await getReporterService().searchProjects(
      { criteria, fields: ['ApplId'], limit: 1 },
      call,
    );
    return page.total > 0;
  } catch (error) {
    const { reason, status } = (error instanceof McpError && error.data) || {};
    if (reason === 'upstream_rejected' && status === 400) return false;
    throw error;
  }
}

/**
 * Reads every coded value, without a request.
 *
 * @throws {McpError} `ambiguous_code`, or `unknown_code` for the values no request could confirm.
 */
function readCodes(filters: ProjectFilters): ReadableValue[] {
  const readable: ReadableValue[] = [];
  const ambiguous: { parent: string; value: string }[] = [];
  const unknown: Rejection[] = [];
  for (const filter of Object.keys(TABLES) as CodedFilter[]) {
    for (const value of filters[filter] ?? []) {
      const reading: Reading = TABLES[filter].read(value);
      if (reading.kind === 'ambiguous') ambiguous.push({ ...reading, value });
      else if (reading.kind === 'unknown') unknown.push({ ...reading, filter, value });
      else readable.push({ ...reading, filter, value });
    }
  }
  if (ambiguous.length > 0) throw ambiguousCode(ambiguous);
  if (unknown.length > 0) throw unknownCode(unknown);
  return readable;
}

/**
 * Resolves every coded filter and turns `project_nums` into core numbers. Refuses what it can before sending
 * anything, then looks up the values left over one after another, since a call may hold one place in the queue.
 *
 * @param filters - Already through `validateFilters`.
 * @throws {McpError} `ambiguous_code`, `unknown_code` listing every refused value, `too_many_unlisted_codes`,
 *   `invalid_identifier`, `ambiguous_identifier`, or whatever the service throws when a lookup fails.
 */
export async function resolveCodes(
  filters: ProjectFilters,
  call: CallBudget,
): Promise<{ codeResolution: CodeResolution[]; filters: ProjectFilters }> {
  const coded = readCodes(filters);
  const grants = readGrantNumbers(filters.project_nums ?? []);

  /** Keyed by what is sent, so that two spellings of one code cost one request. */
  const unlisted = new Map(
    coded
      .filter(({ kind }) => kind === 'unlisted')
      .map((entry) => [`${entry.filter} ${entry.sentAs}`, entry]),
  );
  if (unlisted.size > MAX_CHECKED_VALUES) throw tooManyUnlisted([...unlisted.values()]);

  const refused: Rejection[] = [];
  for (const { filter, sentAs, value } of unlisted.values()) {
    if (!(await hasAwards(filter, sentAs, filters, call))) {
      refused.push({ filter, value, why: 'has no award in any year' });
    }
  }
  if (refused.length > 0) throw unknownCode(refused);
  const sentGrants = await resolveGrantNumbers(grants, call);

  const resolved: ProjectFilters = { ...filters };
  for (const [filter, values] of Map.groupBy(coded, (entry) => entry.filter)) {
    resolved[filter] = [...new Set(values.map(({ sentAs }) => sentAs))];
  }
  if (sentGrants.length > 0) {
    resolved.project_nums = [...new Set(sentGrants.map(({ sent_as }) => sent_as))];
  }

  const codeResolution: CodeResolution[] = [
    ...coded
      .filter(({ kind, sentAs, value }) => kind === 'unlisted' || sentAs !== value)
      .map(({ filter, kind, note, sentAs, value }) => ({
        input: filter,
        value,
        sent_as: sentAs,
        status: kind === 'unlisted' ? ('unlisted_confirmed' as const) : ('normalized' as const),
        note: note ?? null,
      })),
    ...sentGrants.filter(({ note, sent_as, value }) => note !== null || sent_as !== value),
  ];
  return { filters: resolved, codeResolution };
}
