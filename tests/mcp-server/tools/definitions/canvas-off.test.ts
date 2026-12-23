/**
 * @fileoverview A deployment without a canvas: nothing a client reads mentions one, and the tools that need one
 * can't be called. The calls go through a served MCP endpoint, since a tool is switched off as it is registered.
 * @module tests/mcp-server/tools/definitions/canvas-off.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { createWorkerHandler } from '@cyanheads/mcp-ts-core/worker';
import { describe, expect, it } from 'vitest';
import type { ToolGates } from '@/config/server-config.js';
import { buildFundingTools, CLAMP_MODES } from '../../../helpers/funding-tools.js';

/** The canvas by any name a caller would look for: the input, the tools over it, and the SQL side. */
const CANVAS_TALK = /canvas_id|nihreporter_dataframe|DuckDB|\bSQL\b/;

const DATAFRAME_TOOLS = [
  'nihreporter_dataframe_describe',
  'nihreporter_dataframe_query',
  'nihreporter_dataframe_drop',
];

/** Sends one MCP request to a server that has these four tools and returns the response message. */
async function ask(
  gates: Partial<ToolGates>,
  method: 'tools/call' | 'tools/list',
  params: Record<string, unknown> = {},
) {
  const { fetch } = createWorkerHandler({
    name: 'nih-reporter-mcp-server',
    title: 'nih-reporter-mcp-server',
    tools: Object.values(buildFundingTools(gates)),
  });
  const waiting: Promise<unknown>[] = [];
  const response = await fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2026-07-28',
        'Mcp-Method': method,
        ...(typeof params.name === 'string' && { 'Mcp-Name': params.name }),
      },
      body: JSON.stringify({
        id: 1,
        jsonrpc: '2.0',
        method,
        params: {
          ...params,
          _meta: {
            'io.modelcontextprotocol/clientCapabilities': {},
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          },
        },
      }),
    }) as never,
    { LOG_LEVEL: 'emerg' } as never,
    {
      passThroughOnException() {},
      waitUntil: (work: Promise<unknown>) => waiting.push(work),
    } as never,
  );
  const body = await response.text();
  await Promise.all(waiting);
  const message = body.match(/^data: (.*)$/m)?.[1] ?? body;
  return JSON.parse(message) as {
    error?: { code: number; message: string };
    result?: {
      structuredContent?: { error?: { data?: { reason?: string } } };
      tools?: { name: string }[];
    };
  };
}

const toolNames = async (gates: Partial<ToolGates>) =>
  (await ask(gates, 'tools/list')).result?.tools?.map(({ name }) => name);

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
    const call = { name, arguments: { canvas_id: 'AAAAAAAAAA', sql: 'SELECT 1 AS one' } };
    const { error, result } = await ask({ canvasEnabled: false }, 'tools/call', call);
    expect(result?.structuredContent).toBeUndefined();
    expect(error?.message).toContain(name);
  });

  it('is told apart from a canvas that is not there', async () => {
    const call = {
      name: 'nihreporter_dataframe_describe',
      arguments: { canvas_id: 'AAAAAAAAAA' },
    };
    const { result } = await ask({}, 'tools/call', call);
    expect(result?.structuredContent?.error?.data?.reason).toBe('canvas_not_found');
  });
});
