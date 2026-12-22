/**
 * @fileoverview The notes under an answer about the call's own inputs: every field of every entry in the text,
 * one line for each entry, and nothing a caller typed read as Markdown.
 * @module tests/mcp-server/tools/input-notes.test
 */

import { describe, expect, it } from 'vitest';
import {
  appliedFiltersSchema,
  clampedSchema,
  codeResolutionSchema,
  renderAppliedFilters,
  renderClamped,
  renderCodeResolution,
  renderUnmatchedValues,
  unmatchedValuesSchema,
} from '@/mcp-server/tools/input-notes.js';
import { LINE_BREAK } from '@/mcp-server/tools/markdown-text.js';
import { HOSTILE_LINES, LINE_BREAKS } from '../../helpers/markdown.js';

const linesOf = (text: string) => text.split(LINE_BREAK);

/** Each renderer with `value` in every place that holds text from a caller, and how often that is. */
const withValue: { name: string; places: number; render: (value: string) => string }[] = [
  {
    name: 'renderAppliedFilters',
    places: 2,
    render: (value) => renderAppliedFilters([{ filter: 'org_names', values: [value, value] }]),
  },
  {
    name: 'renderCodeResolution',
    places: 3,
    render: (value) =>
      renderCodeResolution([
        {
          input: 'study_sections',
          value,
          sent_as: value,
          status: 'unlisted_confirmed',
          note: value,
        },
      ]),
  },
  {
    name: 'renderUnmatchedValues',
    places: 1,
    render: (value) => renderUnmatchedValues([{ filter: 'org_names', value }]),
  },
];

describe.each(withValue)('$name', ({ places, render }) => {
  it.each(HOSTILE_LINES)('keeps $name inert in each of its places', ({ inert, raw }) => {
    const text = render(raw);
    expect(text.split(inert)).toHaveLength(places + 1);
    expect(linesOf(text)).toHaveLength(2);
  });

  it.each(LINE_BREAKS)('starts no line of its own over a $name', ({ char }) => {
    const text = render(`one${char}- two`);
    expect(linesOf(text)).toHaveLength(2);
    expect(text.split('one - two')).toHaveLength(places + 1);
  });
});

describe('renderAppliedFilters', () => {
  it('says so when no filter is in effect', () => {
    expect(renderAppliedFilters([])).toBe('**Filters applied:** none');
  });

  it('lists each filter with all its values', () => {
    const items = [
      { filter: 'agencies', values: ['NCI', 'DM,BHP'] },
      { filter: 'active_only', values: ['true'] },
      { filter: 'date_filters', values: ['project_end from 2026-12-22'] },
    ];
    expect(appliedFiltersSchema.parse(items)).toEqual(items);
    expect(linesOf(renderAppliedFilters(items))).toEqual([
      '**Filters applied:**',
      '- agencies: NCI; DM,BHP',
      '- active_only: true',
      '- date_filters: project_end from 2026-12-22',
    ]);
  });
});

describe('renderClamped', () => {
  it('says so when no count was cut', () => {
    expect(renderClamped([])).toBe('**Counts served at their cap:** none');
  });

  it('gives what was asked for and what was served', () => {
    const items = [
      { input: 'limit', requested: 501, applied: 500 },
      { input: 'group_limit', requested: 1e20, applied: 100 },
    ];
    expect(clampedSchema.parse(items)).toEqual(items);
    expect(linesOf(renderClamped(items))).toEqual([
      '**Counts served at their cap:**',
      '- limit: 501 requested, 500 applied',
      '- group_limit: 100000000000000000000 requested, 100 applied',
    ]);
  });
});

describe('renderCodeResolution', () => {
  it('says so when no code was changed or checked', () => {
    expect(renderCodeResolution([])).toBe('**Codes rewritten or checked:** none');
  });

  it('gives the value, what was sent, the status, and the note where there is one', () => {
    const items = [
      {
        input: 'agencies',
        value: 'CA',
        sent_as: 'NCI',
        status: 'normalized' as const,
        note: 'CA is the code for NCI inside grant numbers.',
      },
      {
        input: 'org_states',
        value: 'mn',
        sent_as: 'MN',
        status: 'normalized' as const,
        note: null,
      },
      {
        input: 'activity_codes',
        value: 'Q01',
        sent_as: 'Q01',
        status: 'unlisted_confirmed' as const,
        note: null,
      },
    ];
    expect(codeResolutionSchema.parse(items)).toEqual(items);
    expect(linesOf(renderCodeResolution(items))).toEqual([
      '**Codes rewritten or checked:**',
      '- agencies: "CA" sent as "NCI" (normalized). CA is the code for NCI inside grant numbers.',
      '- org_states: "mn" sent as "MN" (normalized)',
      '- activity_codes: "Q01" sent as "Q01" (unlisted_confirmed)',
    ]);
  });
});

describe('renderUnmatchedValues', () => {
  it('tells a finished check that found nothing from one that has not run', () => {
    expect(renderUnmatchedValues([])).toBe('**Values found on no award in the set:** none');
    expect(renderUnmatchedValues(null)).toBe(
      '**Values found on no award in the set:** not checked',
    );
  });

  it('lists each value under its filter', () => {
    const items = [
      { filter: 'org_names', value: 'WESTERMOOR HEALTH AND SCIENCE' },
      { filter: 'org_names', value: 'FENNIMUIR' },
      { filter: 'project_nums', value: 'R01CA900001' },
    ];
    expect(unmatchedValuesSchema.parse(items)).toEqual(items);
    expect(linesOf(renderUnmatchedValues(items))).toEqual([
      '**Values found on no award in the set:**',
      '- org_names: "WESTERMOOR HEALTH AND SCIENCE"',
      '- org_names: "FENNIMUIR"',
      '- project_nums: "R01CA900001"',
    ]);
  });
});
