/**
 * @fileoverview What form clients and models send where a value is optional: blanks, lone values, JSON text,
 * and numbers for text. Each has one clear reading. What has none reaches the schema and is refused.
 * @module tests/mcp-server/tools/optional-input.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { describe, expect, it } from 'vitest';
import {
  blankAsUnset,
  listWithDefault,
  optionalList,
  optionalText,
} from '@/mcp-server/tools/optional-input.js';

const inputSchemaOf = (schema: z.ZodType) => {
  const { $schema: _, ...advertised } = z.toJSONSchema(schema, { io: 'input' });
  return advertised;
};

const BLANKS = [undefined, null, '', '   ', '\n\t'];

const codes = optionalList(z.string(), {
  max: 3,
  description: 'Some codes.',
  itemDescription: 'One code.',
});
const years = optionalList(z.number().int().min(1985), {
  max: 3,
  description: 'Some years.',
  itemDescription: 'One year.',
});
const ranges = optionalList(
  z.strictObject({
    field: z.enum(['start', 'end']),
    from: blankAsUnset(z.string().optional()),
  }),
  { max: 2, description: 'Some ranges.', itemDescription: 'One range.' },
);
const parts = listWithDefault(z.enum(['title', 'terms']), {
  max: 2,
  defaults: ['title', 'terms'],
  description: 'Some parts.',
  itemDescription: 'One part.',
});

describe('optionalText', () => {
  const text = optionalText('Some text.');

  it.each(BLANKS)('reads %j as unset', (value) => {
    expect(text.parse(value)).toBeUndefined();
  });

  it('trims the ends and keeps the inside', () => {
    expect(text.parse('  marsh  birds\n')).toBe('marsh  birds');
  });

  it.each([
    ['Children’s Hospital', "Children's Hospital"],
    ['‘marsh’', "'marsh'"],
    ['“marsh birds”', '"marsh birds"'],
    ['PA–20‑185', 'PA-20-185'],
    ['marsh — birds', 'marsh — birds'],
  ])('reads the typeset punctuation of %j as %j', (value, plain) => {
    expect(text.parse(value)).toBe(plain);
    expect(codes.parse([value])).toEqual([plain]);
  });

  it.each([
    [0, '0'],
    [40, '40'],
    [10_000_001, '10000001'],
    [Number.MAX_SAFE_INTEGER, '9007199254740991'],
  ])('reads the number %j as its digits', (value, digits) => {
    expect(text.parse(value)).toBe(digits);
  });

  it.each([Number.MAX_SAFE_INTEGER + 1, 1e20, 1.5, Number.NaN, true, ['marsh'], { text: 'marsh' }])(
    'refuses %j, whose text is not known',
    (value) => {
      expect(text.safeParse(value).success).toBe(false);
    },
  );

  it('advertises plain optional text', () => {
    expect(inputSchemaOf(z.object({ text }))).toEqual({
      type: 'object',
      properties: { text: { type: 'string', description: 'Some text.' } },
    });
  });
});

describe('optionalList', () => {
  it.each([...BLANKS, [], [''], [null, ' '], '[]', '[""]', '[null]'])(
    'reads %j as unset',
    (value) => {
      expect(codes.parse(value)).toBeUndefined();
      expect(years.parse(value)).toBeUndefined();
      expect(ranges.parse(value)).toBeUndefined();
    },
  );

  it.each<{ name: string; value: unknown; want: string[] }>([
    { name: 'a list', value: ['NCI', 'NIA'], want: ['NCI', 'NIA'] },
    { name: 'a lone value', value: 'NCI', want: ['NCI'] },
    // One institute's abbreviation has a comma in it.
    { name: 'a lone value with a comma', value: 'DM,BHP', want: ['DM,BHP'] },
    { name: 'a list as JSON text', value: ' ["NCI", "DM,BHP"]', want: ['NCI', 'DM,BHP'] },
    {
      name: 'entries with blanks around and among them',
      value: [' NCI ', '', null],
      want: ['NCI'],
    },
    { name: 'numbers for text', value: [5, '4N', 40], want: ['5', '4N', '40'] },
    { name: 'a lone number for text', value: 5, want: ['5'] },
    { name: 'numbers for text, inside JSON', value: '[5, "4N"]', want: ['5', '4N'] },
    { name: 'text in brackets that is not JSON', value: '[CIDH]', want: ['[CIDH]'] },
    { name: 'JSON text that breaks off', value: '["NCI"', want: ['["NCI"'] },
    { name: 'an entry that looks like JSON', value: ['["NCI"]'], want: ['["NCI"]'] },
    {
      name: 'digits and words JSON would convert',
      value: ['0040', 'true', 'null'],
      want: ['0040', 'true', 'null'],
    },
  ])('takes $name', ({ value, want }) => {
    expect(codes.parse(value)).toEqual(want);
  });

  it.each<{ name: string; value: unknown; want: number[] }>([
    { name: 'numbers', value: [2023, 2024], want: [2023, 2024] },
    { name: 'a lone number', value: 2024, want: [2024] },
    { name: 'a number as text', value: '2024', want: [2024] },
    { name: 'numbers as text', value: ['2023', ' 2024 '], want: [2023, 2024] },
    { name: 'a list as JSON text', value: '[2023,"2024"]', want: [2023, 2024] },
  ])('takes $name for a list of numbers', ({ value, want }) => {
    expect(years.parse(value)).toEqual(want);
  });

  it.each<{ name: string; value: unknown }>([
    { name: 'an object', value: { field: 'start', from: '2024-01-01' } },
    { name: 'an object as JSON text', value: '{"field":"start","from":"2024-01-01"}' },
    { name: 'objects as JSON text', value: '[{"field":"start","from":"2024-01-01"}]' },
    { name: 'a list of JSON texts', value: ['{"field":"start","from":"2024-01-01"}'] },
  ])('takes $name for a list of objects', ({ value }) => {
    expect(ranges.parse(value)).toEqual([{ field: 'start', from: '2024-01-01' }]);
  });

  it('reads a blank inside an entry as unset too', () => {
    expect(ranges.parse([{ field: 'start', from: ' ' }])).toEqual([{ field: 'start' }]);
  });

  it.each<{ name: string; schema: z.ZodType; value: unknown }>([
    { name: 'a number whose digits are lost', schema: codes, value: [1e20] },
    { name: 'a fraction for text', schema: codes, value: [1.5] },
    { name: 'a switch for text', schema: codes, value: [true] },
    { name: 'a list inside the list', schema: codes, value: [['NCI']] },
    { name: 'an object for text', schema: codes, value: [{ code: 'NCI' }] },
    { name: 'words for a number', schema: years, value: ['last year'] },
    { name: 'a number out of range', schema: years, value: [1984] },
    { name: 'a number out of range, as text', schema: years, value: ['1984'] },
    {
      name: 'an object with a key it does not know',
      schema: ranges,
      value: [{ field: 'start', until: 'x' }],
    },
    { name: 'more entries than the most', schema: codes, value: ['A', 'B', 'C', 'D'] },
  ])('refuses $name', ({ schema, value }) => {
    expect(schema.safeParse(value).success).toBe(false);
  });

  it('counts entries against the most once the blanks are gone', () => {
    expect(codes.parse(['A', '', 'B', null, 'C'])).toEqual(['A', 'B', 'C']);
  });

  it('advertises an optional array with its limit and its item', () => {
    expect(inputSchemaOf(z.object({ codes }))).toEqual({
      type: 'object',
      properties: {
        codes: {
          type: 'array',
          description: 'Some codes.',
          items: { type: 'string', description: 'One code.' },
          maxItems: 3,
        },
      },
    });
  });
});

describe('listWithDefault', () => {
  it.each([...BLANKS, [], [''], '[]'])('falls back to the defaults for %j', (value) => {
    expect(parts.parse(value)).toEqual(['title', 'terms']);
  });

  it.each([
    [['terms'], ['terms']],
    ['terms', ['terms']],
    ['["terms","title"]', ['terms', 'title']],
    [[' terms '], ['terms']],
  ])('reads %j', (value, want) => {
    expect(parts.parse(value)).toEqual(want);
  });

  it('refuses a value outside the enum instead of falling back', () => {
    expect(parts.safeParse(['authors']).success).toBe(false);
  });

  it('gives each call defaults of its own', () => {
    parts.parse(undefined).push('title');
    expect(parts.parse(undefined)).toEqual(['title', 'terms']);
  });

  it('advertises the defaults and requires nothing', () => {
    expect(inputSchemaOf(z.object({ parts }))).toEqual({
      type: 'object',
      properties: {
        parts: {
          type: 'array',
          description: 'Some parts.',
          default: ['title', 'terms'],
          items: { type: 'string', enum: ['title', 'terms'], description: 'One part.' },
          maxItems: 2,
        },
      },
    });
  });
});

describe('blankAsUnset', () => {
  const role = blankAsUnset(z.enum(['leads', 'pays']).default('leads')).describe('A role.');
  const day = blankAsUnset(z.iso.date().optional()).describe('A day.');

  it.each(BLANKS)('reads %j as unset', (value) => {
    expect(role.parse(value)).toBe('leads');
    expect(day.parse(value)).toBeUndefined();
  });

  it('passes on what is not blank, for the schema to judge', () => {
    expect(role.parse('pays')).toBe('pays');
    expect(role.safeParse('both').success).toBe(false);
    expect(day.parse('2024-02-29')).toBe('2024-02-29');
    expect(day.safeParse('2023-02-29').success).toBe(false);
    expect(day.safeParse(0).success).toBe(false);
  });

  it('advertises what it wraps and requires nothing', () => {
    expect(inputSchemaOf(z.object({ role }))).toEqual({
      type: 'object',
      properties: {
        role: {
          type: 'string',
          enum: ['leads', 'pays'],
          default: 'leads',
          description: 'A role.',
        },
      },
    });
    expect(inputSchemaOf(z.object({ day }))).toMatchObject({
      properties: { day: { type: 'string', format: 'date', description: 'A day.' } },
    });
    expect(inputSchemaOf(z.object({ day }))).not.toHaveProperty('required');
  });
});
