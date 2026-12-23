/**
 * @fileoverview The metric a clamped count adds to. In a file of its own because it replaces the framework's
 * counter, which is where this server's telemetry leaves the process.
 * @module tests/mcp-server/tools/count-input-telemetry.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, expect, it, vi } from 'vitest';
import { countInput } from '@/mcp-server/tools/count-input.js';

const recorded = vi.hoisted(() => [] as { attributes: unknown; name: string; value: number }[]);

vi.mock('@cyanheads/mcp-ts-core/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cyanheads/mcp-ts-core/utils')>()),
  createCounter: (name: string) => ({
    add: (value: number, attributes: unknown) => recorded.push({ attributes, name, value }),
  }),
}));

const limit = countInput({ name: 'limit', default: 25, cap: 100, description: 'Rows.' });
const sample = countInput({ name: 'sample', default: 5, cap: 10, description: 'Rows.' });

beforeEach(() => {
  recorded.length = 0;
});

it('adds one for each clamped count, tagged with the tool and the input and nothing else', () => {
  const ctx = createMockContext();
  limit.apply(5000, ctx, 'nihreporter_search_projects');
  sample.apply(11, ctx, 'nihreporter_analyze_funding');
  expect(recorded).toEqual([
    {
      name: 'nihreporter.input.clamped',
      value: 1,
      attributes: {
        'mcp.tool.name': 'nihreporter_search_projects',
        'nihreporter.input.name': 'limit',
      },
    },
    {
      name: 'nihreporter.input.clamped',
      value: 1,
      attributes: {
        'mcp.tool.name': 'nihreporter_analyze_funding',
        'nihreporter.input.name': 'sample',
      },
    },
  ]);
});

it('adds one for a count above a cap that the operator lowered', () => {
  const ctx = createMockContext();
  expect(limit.apply(50, ctx, 'nihreporter_dataframe_query', 40)).toEqual({
    clamped: [{ applied: 40, input: 'limit', requested: 50 }],
    value: 40,
  });
  expect(recorded).toHaveLength(1);
  // A higher one doesn't raise the cap.
  expect(limit.apply(150, ctx, 'nihreporter_dataframe_query', 400).value).toBe(100);
});

it('adds nothing for a count within its cap', () => {
  limit.apply(100, createMockContext(), 'nihreporter_search_projects');
  expect(recorded).toEqual([]);
});
