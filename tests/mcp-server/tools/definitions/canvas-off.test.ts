/**
 * @fileoverview A deployment without a canvas: nothing a client reads mentions one, and the tools that need one
 * can't be called. The calls go through a served MCP endpoint, since a tool is switched off as it is registered.
 * @module tests/mcp-server/tools/definitions/canvas-off.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { describe, expect, it } from 'vitest';
import type { ToolGates } from '@/config/server-config.js';
import { buildFundingTools, CLAMP_MODES } from '../../../helpers/funding-tools.js';
import { serveTools } from '../../../helpers/served-tools.js';

/** The canvas by any name a caller would look for: the input, the tools over it, and the SQL side. */
const CANVAS_TALK = /canvas_id|nihreporter_dataframe|DuckDB|\bSQL\b/;

const DATAFRAME_TOOLS = [
  'nihreporter_dataframe_describe',
  'nihreporter_dataframe_query',
  'nihreporter_dataframe_drop',
];

const server = (gates: Partial<ToolGates>) => serveTools(Object.values(buildFundingTools(gates)));

const toolNames = async (gates: Partial<ToolGates>) =>
  (await server(gates).list()).map(({ name }) => name);

describe.each(CLAMP_MODES)('the analysis while $mode', ({ clampLimits }) => {
  const { analyze } = buildFundingTools({ canvasEnabled: false, clampLimits });
  const { analyze: withCanvas } = buildFundingTools({ clampLimits });

  it('takes no canvas_id, and says so nowhere in its input', () => {
    expect(Object.keys(analyze.input.shape)).not.toContain('canvas_id');
    expect(JSON.stringify(z.toJSONSchema(analyze.input, { io: 'input' }))).not.toMatch(CANVAS_TALK);
    // With one it does, or this pattern would find nothing anywhere.
    expect(JSON.stringify(z.toJSONSchema(withCanvas.input, { io: 'input' }))).toMatch(CANVAS_TALK);
  });

  it('says what one call can do in place of how to go on', () => {
    expect(analyze.description).toBe(
      "Total NIH funding for a set of awards or a group of investigators, broken down by year, institute, organization, and more. Each dollar is counted once: a subproject counts only when its parent award isn't in the set. One call totals up to 15,000 rows. If a large set runs out of time, repeat the call: what was read is kept for an hour.",
    );
  });

  it('declares no error that sends a caller to a canvas', () => {
    expect(JSON.stringify(analyze.errors)).not.toMatch(CANVAS_TALK);
    const recoveryOf = (reason: string) =>
      analyze.errors?.find((error) => error.reason === reason)?.recovery;
    expect(recoveryOf('conflicting_filters')).toMatch(/to total every active award\.$/);
    expect(recoveryOf('cohort_too_large')).toBe(
      'This deployment can total at most 15,000 rows at once. Narrow fiscal_years, agencies, or activity_codes until each nihreporter_analyze_funding call fits, and report each result separately.',
    );
  });

  it('describes no canvas in its output', () => {
    expect(JSON.stringify(z.toJSONSchema(analyze.output))).not.toMatch(CANVAS_TALK);
  });
});

describe('what a client can call', () => {
  it('is the analysis alone when there is no canvas', async () => {
    expect(await toolNames({ canvasEnabled: false })).toEqual(['nihreporter_analyze_funding']);
  });

  it('is everything but the drop when that is not turned on', async () => {
    expect((await toolNames({ dataframeDropEnabled: false }))?.toSorted()).toEqual([
      'nihreporter_analyze_funding',
      'nihreporter_dataframe_describe',
      'nihreporter_dataframe_query',
    ]);
  });

  it('is all four when everything is on', async () => {
    expect(await toolNames({})).toHaveLength(4);
  });

  it.each(DATAFRAME_TOOLS)('is not %s without a canvas', async (name) => {
    const { error, result } = await server({ canvasEnabled: false }).call(name, {
      canvas_id: 'AAAAAAAAAA',
      sql: 'SELECT 1 AS one',
    });
    expect(result?.structuredContent).toBeUndefined();
    expect(error?.message).toContain(name);
  });

  it('is told apart from a canvas that is not there', async () => {
    const { result } = await server({}).call('nihreporter_dataframe_describe', {
      canvas_id: 'AAAAAAAAAA',
    });
    expect(result?.structuredContent?.error?.data?.reason).toBe('canvas_not_found');
  });
});
