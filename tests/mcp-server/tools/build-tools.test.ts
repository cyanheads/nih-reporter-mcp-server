/**
 * @fileoverview The tool list under every setting of the switches. The lists are read from a served endpoint,
 * since a tool that is switched off is built all the same and only the registry leaves it out.
 * @module tests/mcp-server/tools/build-tools.test
 */

import type { AnyToolDefinition } from '@cyanheads/mcp-ts-core';
import { describe, expect, it } from 'vitest';
import { buildTools } from '@/mcp-server/tools/build-tools.js';
import { ALL_TOOLS, capsOf, DEPLOYMENTS, maximumsIn } from '../../fixtures/tool-list.js';
import { serveTools } from '../../helpers/served-tools.js';

const CANVAS_ID = 'AAAAAAAAAA';

describe.each(DEPLOYMENTS)(
  'with canvas $canvasEnabled, clamping $clampLimits, drop $dataframeDropEnabled',
  ({ listed, ...gates }) => {
    const tools = buildTools(gates);
    const server = serveTools(tools);
    const hidden = ALL_TOOLS.filter((name) => !listed.includes(name));

    it('builds all nine tools in one order, the disabled ones too', () => {
      expect(tools.map(({ name }) => name)).toEqual(ALL_TOOLS);
    });

    it('lists the tools that can be called, in that order', async () => {
      expect((await server.list()).map(({ name }) => name)).toEqual(listed);
    });

    it('gives every count a maximum exactly when it refuses counts above one', async () => {
      const caps = capsOf(listed);
      expect(maximumsIn(await server.list())).toEqual(
        gates.clampLimits
          ? Object.fromEntries(Object.keys(caps).map((input) => [input, null]))
          : caps,
      );
    });

    it('sends a client to no tool it cannot call', async () => {
      // What a listed tool says of itself and its input and output, and the way out of each of its errors.
      const callable: AnyToolDefinition[] = tools.filter(({ name }) => listed.includes(name));
      const texts = JSON.stringify([await server.list(), callable.map(({ errors }) => errors)]);
      expect(new Set(texts.match(/nihreporter_[a-z_]+/g))).toEqual(new Set(listed));
    });

    // A deployment that hides nothing has no case here.
    it.each(hidden)('refuses a call to %s', async (name) => {
      const { error, result } = await server.call(name, { canvas_id: CANVAS_ID, sql: 'SELECT 1' });
      expect(result).toBeUndefined();
      expect(error?.message).toContain(name);
    });
  },
);

describe('the log', () => {
  /** What a caller got wrong, which no operator has to look at. */
  const CALLER_MISTAKES = [
    'ambiguous_code',
    'ambiguous_identifier',
    'canvas_full',
    'canvas_not_found',
    'cohort_too_large',
    'conflicting_filters',
    'denied_function',
    'denied_function_in_plan',
    'invalid_filter',
    'invalid_identifier',
    'invalid_name',
    'invalid_range',
    'invalid_sql',
    'invalid_text',
    'missing_table',
    'multi_statement',
    'no_filters',
    'non_select_statement',
    'offset_beyond_window',
    'one_direction_required',
    'one_selector_required',
    'plan_operator_not_allowed',
    'sql_execution_error',
    'sql_read_only',
    'system_catalog_access',
    'too_many_unlisted_codes',
    'unknown_code',
  ];

  it("keeps a caller's mistakes below the faults an operator looks for", () => {
    const declared = buildTools({
      canvasEnabled: true,
      clampLimits: true,
      dataframeDropEnabled: true,
    }).flatMap(({ errors }: AnyToolDefinition) => errors ?? []);
    const at = (severity: string | undefined) =>
      [
        ...new Set(declared.filter((e) => e.severity === severity).map(({ reason }) => reason)),
      ].toSorted();
    expect(at('notice')).toEqual(CALLER_MISTAKES);
    expect(at(undefined)).toEqual([
      'canvas_busy',
      'deadline_exceeded',
      'query_timeout',
      'queue_full',
      'unexpected_response',
      'upstream_refused',
      'upstream_rejected',
      'upstream_unavailable',
    ]);
  });
});

describe('a deployment', () => {
  it('shares no state with one built beside it', async () => {
    const off = { canvasEnabled: false, clampLimits: false, dataframeDropEnabled: false };
    const first = serveTools(
      buildTools({ canvasEnabled: true, clampLimits: true, dataframeDropEnabled: true }),
    );
    const second = serveTools(buildTools(off));
    expect(await second.list()).toHaveLength(6);
    expect(await first.list()).toHaveLength(9);
  });
});
