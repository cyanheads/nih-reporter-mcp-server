/**
 * @fileoverview Count inputs above, at, and below their limits, with the clamp on and off, and what each mode
 * advertises. The counter behind a clamp is in `count-input-telemetry.test.ts`.
 * @module tests/mcp-server/tools/count-input.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { createMockContext, type MockContextLogger } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { countInput } from '@/mcp-server/tools/count-input.js';

const rows = countInput({ name: 'row_limit', default: 25, cap: 500, description: 'Rows to list.' });
const clamping = rows.schema({ clampLimits: true });
const strict = rows.schema({ clampLimits: false });

/** A count taken the way a handler takes it, and what it wrote to the log. */
function take(value: unknown) {
  const ctx = createMockContext();
  const taken = rows.apply(clamping.parse(value), ctx, 'nihreporter_search_projects');
  return { logged: (ctx.log as MockContextLogger).calls, taken };
}

const advertised = (schema: z.ZodType) => {
  const { properties, required } = z.toJSONSchema(z.object({ rows: schema }), { io: 'input' });
  return { required, rows: properties?.rows };
};

describe.each([
  { mode: 'with the clamp on', schema: clamping },
  { mode: 'with the clamp off', schema: strict },
])('$mode', ({ schema }) => {
  it('falls back to the default', () => {
    expect(schema.parse(undefined)).toBe(25);
  });

  it('takes the least and the most', () => {
    expect(schema.parse(1)).toBe(1);
    expect(schema.parse(500)).toBe(500);
  });

  it.each([0, -1, -1e20, 2.5, 499.999, Number.NaN, Number.POSITIVE_INFINITY, '25', null])(
    'refuses %j',
    (value) => {
      expect(schema.safeParse(value).success).toBe(false);
    },
  );
});

describe('a count above its cap', () => {
  it.each([501, 100_000, Number.MAX_SAFE_INTEGER + 2, 1e20])(
    'is served at the cap when %d is asked for, and reported',
    (requested) => {
      const { logged, taken } = take(requested);
      expect(taken).toEqual({
        value: 500,
        clamped: { input: 'row_limit', requested, applied: 500 },
      });
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({
        level: 'info',
        data: {
          tool: 'nihreporter_search_projects',
          input: 'row_limit',
          requested,
          applied: 500,
        },
      });
    },
  );

  it.each([501, 1e20])('is refused when the clamp is off: %d', (requested) => {
    expect(strict.safeParse(requested).success).toBe(false);
  });
});

describe('a count within its cap', () => {
  it.each([1, 25, 500])('is served as asked, without a word: %d', (requested) => {
    expect(take(requested)).toEqual({ logged: [], taken: { value: requested, clamped: null } });
  });
});

describe('a count that may be zero', () => {
  const sample = countInput({
    name: 'sample',
    default: 0,
    min: 0,
    cap: 10,
    description: 'Rows to sample.',
  });

  it('takes zero and nothing below it', () => {
    const schema = sample.schema({ clampLimits: true });
    expect(schema.parse(undefined)).toBe(0);
    expect(schema.parse(0)).toBe(0);
    expect(schema.safeParse(-1).success).toBe(false);
    expect(sample.apply(0, createMockContext(), 'nihreporter_search_projects')).toEqual({
      value: 0,
      clamped: null,
    });
  });

  it('advertises zero as the least', () => {
    expect(advertised(sample.schema({ clampLimits: true })).rows).toMatchObject({
      default: 0,
      minimum: 0,
    });
  });
});

describe('what is advertised', () => {
  it('has no maximum with the clamp on, and the description says what happens', () => {
    const { required, rows: shown } = advertised(clamping);
    expect(shown).toEqual({
      type: 'integer',
      default: 25,
      minimum: 1,
      description: expect.stringMatching(/^Rows to list\. .*500.*500/),
    });
    expect(required).toBeUndefined();
  });

  it('has the cap as its maximum with the clamp off', () => {
    const { required, rows: shown } = advertised(strict);
    expect(shown).toEqual({
      type: 'integer',
      default: 25,
      minimum: 1,
      maximum: 500,
      description: expect.stringMatching(/^Rows to list\. .*500/),
    });
    expect(required).toBeUndefined();
  });
});
