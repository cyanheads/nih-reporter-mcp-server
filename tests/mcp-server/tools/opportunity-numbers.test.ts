/**
 * @fileoverview Opportunity number normalization, punctuation-only filtering, linear-time substring and `*`
 * wildcard matching, and multi/partial-match grouping.
 * @module tests/mcp-server/tools/opportunity-numbers.test
 */

import { describe, expect, it } from 'vitest';
import {
  hasFilterText,
  normalizeOpportunityNumber,
  opportunityMatches,
  sharedOpportunities,
} from '@/mcp-server/tools/opportunity-numbers.js';

function cpuMicros(run: () => void): number {
  const before = process.threadCpuUsage();
  run();
  const { system, user } = process.threadCpuUsage(before);
  return system + user;
}

describe('hasFilterText', () => {
  it.each(['PAR-21-035', 'PA-20-18', 'PAR-21-*', '3M', 'A&M', 'Université', '0'])(
    'accepts %j',
    (value) => {
      expect(hasFilterText(value)).toBe(true);
    },
  );

  it.each(['', '   ', '*', '***', '-', '---', '.', ' - * . '])('rejects %j', (value) => {
    expect(hasFilterText(value)).toBe(false);
  });
});

describe('normalizeOpportunityNumber', () => {
  it.each([
    ['PAR-21-035', ['PAR-21-035']],
    ['par-21-035', ['par-21-035']],
    ['CA98-013', ['CA98-013']],
    ['HL94-04B', ['HL94-04B']],
    ['PSAA-084', ['PSAA-084']],
    ['PA-20-185-*', ['PA-20-185-*']],
    ['PA-20-185-', ['PA-20-185-']],
    ['A--B', ['A--B']],
    ['PA-20-18', ['PA-20-18']],
    ['RFA-CA-21', ['RFA-CA-21']],
    ['PAR-21-*', ['PAR-21-*']],
    ['RFA-*-21-001', ['RFA-*-21-001']],
    ['AR-21-035', ['AR-21-035']],
  ])('leaves %j unchanged', (input, expected) => {
    expect(normalizeOpportunityNumber(input)).toEqual({ kind: 'unchanged', values: expected });
  });

  it.each([
    ['PAR 21-035', ['PAR-21-035']],
    ['PAR - 21 - 035', ['PAR-21-035']],
    ['RFA CA 21 001', ['RFA-CA-21-001']],
    ['RFA-CA  21-001', ['RFA-CA-21-001']],
    ['RFA-CA-21 001', ['RFA-CA-21-001']],
    ['PAR  21  *', ['PAR-21-*']],
    ['PA-20-185 -', ['PA-20-185-']],
    ['HL94 04B —', ['HL94-04B-']],
    ['PAR 21 * -', ['PAR-21-*-']],
    ['RFA CA 21 001 - *', ['RFA-CA-21-001-*']],
  ])('joins space-separated parts of %j with hyphens', (input, expected) => {
    expect(normalizeOpportunityNumber(input)).toEqual({ kind: 'joined', values: expected });
  });

  it.each([
    ['PAR-21-035 RFA-CA-21-001', ['PAR-21-035', 'RFA-CA-21-001']],
    ['PAR-21-035   RFA-CA-21-001   CA98-013', ['PAR-21-035', 'RFA-CA-21-001', 'CA98-013']],
    ['par-21-035 rfa-ca-21-001', ['par-21-035', 'rfa-ca-21-001']],
    ['PAR-21-035 PAR-21-035', ['PAR-21-035']],
  ])('splits space-separated whole numbers in %j', (input, expected) => {
    expect(normalizeOpportunityNumber(input)).toEqual({ kind: 'split', values: expected });
  });

  it.each([' and ', ' OR ', ',', ', and ', '; ', '—', ' — ', ' ', '\n'])(
    'keeps both sides of %j',
    (separator) => {
      const result = normalizeOpportunityNumber(`RFA-CA-21-001${separator}PAR 21-035`);
      expect(result.values).toEqual(['RFA-CA-21-001', 'PAR-21-035']);
    },
  );

  it.each([
    ['CA98-013 HL94-04B', ['CA98-013', 'HL94-04B']],
    ['RFA CA 21 001 and RFA-CA-21 002', ['RFA-CA-21-001', 'RFA-CA-21-002']],
    ['PAR—21—035—PA—20—185', ['PAR-21-035', 'PA-20-185']],
    ['PA-20-185 (COVID-19)', ['PA-20-185']],
    ['PA-20-185 (R01)', ['PA-20-185']],
    ['PA-20-185 (Parent R01 Clinical Trial Required)', ['PA-20-185']],
    ['RFA-CA-21 PA-20-185', ['RFA-CA-21', 'PA-20-185']],
    ['PA-20 PAR-21', ['PA-20', 'PAR-21']],
    ['PA-20-185 PAR-21', ['PA-20-185', 'PAR-21']],
    ['RFA-CA-21 PA-20', ['RFA-CA-21', 'PA-20']],
    ['PA-20-185 and PSAA-084 -', ['PA-20-185', 'PSAA-084-']],
    ['(PA-20-185)', ['PA-20-185']],
    ['RFA-CA-21-001 and RFA-CA-21-002', ['RFA-CA-21-001', 'RFA-CA-21-002']],
    ['PA-20-185 (Parent R01) and PAR-21-*', ['PA-20-185', 'PAR-21-*']],
  ] as const)('distinguishes numbers and labels in %j', (input, values) => {
    expect(normalizeOpportunityNumber(input).values).toEqual(values);
  });

  it.each([
    'PA-20-185 (RFA-CA-21)',
    'PA-20-185 (CA98)',
    'PA-20-185 (ca98)',
    'PA-20-185 (PAR97)',
    'PA-20-185 (21-035)',
    'PA-20-185 (94—04B)',
    'PA-20-185 (21 035)',
    'PA-20-185 (035)',
    'PA-20-185 COVID-19',
    'PA-20-185 (PAR-21)',
    'PA-20-185 (HL94-04B)',
    'PA-20-185 (PSAA 084)',
    'PAR-21-035 and 2024-12-27',
    'PA-20-185 (R01) or',
  ])('does not silently drop a possible filter in %j', (input) => {
    expect(normalizeOpportunityNumber(input).kind).toBe('invalid');
  });
});

describe('opportunityMatches', () => {
  it.each([
    ['PAR-21-035', 'PAR-21-035', true],
    ['par-21-035', 'PAR-21-035', true],
    ['AR-21-035', 'PAR-21-035', true],
    ['PA-20-18', 'PA-20-185', true],
    ['PA-20-18', 'PA-20-186', true],
    ['PAR-21-*', 'PAR-21-035', true],
    ['RFA-*-21-001', 'RFA-LM-21-001', true],
    ['RFA-*-21-001', 'RFA-TW-21-001', true],
    ['RFA-**-21-001', 'RFA-TW-21-001', true],
    ['RFA-*-21-001', 'RFA-21-001', false],
    ['RFA-CA-21-001', 'PAR-21-035', false],
    ['PAR-*-002', 'PAR-00-001', false],
    ['***', 'PAR-21-035', false],
  ])('matches %j against %j -> %s', (pattern, actual, expected) => {
    expect(opportunityMatches(pattern, actual)).toBe(expected);
  });
});

describe('sharedOpportunities', () => {
  const rows = ['PA-20-185', 'PA-20-185', 'PA-20-186', 'PAR-21-035', null];

  it('omits exact single matches ignoring case', () => {
    expect(sharedOpportunities({ opportunity_numbers: ['PAR-21-035'] }, rows)).toEqual([]);
    expect(sharedOpportunities({ opportunity_numbers: ['par-21-035'] }, rows)).toEqual([]);
  });

  it('reports a single match when matched only as a substring or wildcard', () => {
    expect(sharedOpportunities({ opportunity_numbers: ['AR-21-035'] }, rows)).toEqual([
      { values: ['AR-21-035'], opportunities: [{ number: 'PAR-21-035', awardYears: 1 }] },
    ]);
    expect(sharedOpportunities({ opportunity_numbers: ['PAR-21-*'] }, rows)).toEqual([
      { values: ['PAR-21-*'], opportunities: [{ number: 'PAR-21-035', awardYears: 1 }] },
    ]);
  });

  it('reports multiple matched numbers ordered by award-years then number, grouping equivalent values', () => {
    expect(sharedOpportunities({ opportunity_numbers: ['PA-20-18', 'PA-20-18*'] }, rows)).toEqual([
      {
        values: ['PA-20-18', 'PA-20-18*'],
        opportunities: [
          { number: 'PA-20-185', awardYears: 2 },
          { number: 'PA-20-186', awardYears: 1 },
        ],
      },
    ]);
  });

  it('returns empty when nothing matches or no filter is given', () => {
    expect(sharedOpportunities({ opportunity_numbers: ['NONE-99-999'] }, rows)).toEqual([]);
    expect(sharedOpportunities({ opportunity_numbers: undefined }, rows)).toEqual([]);
    expect(sharedOpportunities({ opportunity_numbers: ['PA-20-18'] }, [null, null])).toEqual([]);
  });
});

describe('linear-time scaling (5k -> 320k)', () => {
  const SMALL = 5_000;
  const LARGE = 320_000;
  const SCALE = LARGE / SMALL;

  const SHAPES = {
    'adversarial alternating * runs': (n: number) => ({
      pattern: `${'A*'.repeat(Math.floor(n / 2))}Z`,
      actual: 'A'.repeat(n),
    }),
    'adversarial repeated segment wildcards': (n: number) => ({
      pattern: `${'PAR-*'.repeat(Math.floor(n / 5))}999`,
      actual: 'PAR-21-035'.repeat(Math.floor(n / 10)),
    }),
    'leading * run': (n: number) => ({
      pattern: `${'*'.repeat(n)}A`,
      actual: 'B'.repeat(n),
    }),
    'section line breaks': (n: number) => ({
      pattern: `${'§1 x'.repeat(Math.floor(n / 4))}\ny`,
      actual: `${'§1 x'.repeat(Math.floor(n / 4))}\nz`,
    }),
    'crlf spaces': (n: number) => ({
      pattern: `${'  \r\n'.repeat(Math.floor(n / 4))}A`,
      actual: `${'  \r\n'.repeat(Math.floor(n / 4))}B`,
    }),
  } as const;

  it.each(Object.keys(SHAPES) as (keyof typeof SHAPES)[])(
    'opportunityMatches and normalizeOpportunityNumber scale linearly for %s',
    (shape) => {
      const small = SHAPES[shape](SMALL);
      const large = SHAPES[shape](LARGE);

      // Warm up JIT before paired measurements.
      opportunityMatches(small.pattern, small.actual);
      normalizeOpportunityNumber(small.pattern);

      let smallUs = 0;
      let largeUs = 0;
      let rounds = 0;
      while (rounds < 4 || smallUs < 5_000) {
        smallUs += cpuMicros(() => {
          for (let i = 0; i < SCALE; i++) {
            opportunityMatches(small.pattern, small.actual);
            normalizeOpportunityNumber(small.pattern);
          }
        });
        largeUs += cpuMicros(() => {
          opportunityMatches(large.pattern, large.actual);
          normalizeOpportunityNumber(large.pattern);
        });
        rounds += 1;
        if (rounds >= 32) break;
      }

      const perCallRatio = (largeUs / Math.max(smallUs, 1)) * SCALE;
      expect(perCallRatio).toBeLessThan(256);
    },
    0,
  );
});
