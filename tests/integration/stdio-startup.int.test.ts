/**
 * @fileoverview The server started over stdio under each setting an operator can choose: what it lists and says
 * of itself, that its parts are connected, how it ends, and which settings it refuses to start with.
 * @module tests/integration/stdio-startup.int.test
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  ALL_TOOLS,
  capsOf,
  DEFAULT_TOOLS,
  type ListedTool,
  maximumsIn,
  TOOLS_WITHOUT_CANVAS,
} from '../fixtures/tool-list.js';
import type { CallResult } from '../helpers/served-tools.js';
import { type StdioServer, useStdioServers } from '../helpers/stdio-server.js';

// A process that starts in half a second takes many times that on a busy machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });
const start = useStdioServers();

const { version } = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
) as { version: string };

interface Greeting {
  instructions: string;
  serverInfo: { name: string; title?: string; version: string };
}

/** Opens a session as a client does, and asks what there is to call. */
async function open(server: StdioServer): Promise<{ greeting: Greeting; tools: ListedTool[] }> {
  const greeting = await server.request<Greeting>('initialize', {
    capabilities: {},
    clientInfo: { name: 'startup-test', version: '1.0.0' },
    protocolVersion: '2025-06-18',
  });
  server.notify('notifications/initialized');
  const { tools } = await server.request<{ tools: ListedTool[] }>('tools/list');
  return { greeting, tools };
}

const toolsNamedIn = (text: string) => new Set(text.match(/nihreporter_\w+/g));

describe('a server', () => {
  it.each([
    { name: 'nobody configured', settings: {}, listed: DEFAULT_TOOLS, hasCanvas: true },
    {
      name: 'that may delete canvases',
      settings: { NIHREPORTER_DATAFRAME_DROP_ENABLED: 'true' },
      listed: ALL_TOOLS,
      hasCanvas: true,
    },
    {
      name: 'without a canvas',
      settings: { CANVAS_PROVIDER_TYPE: 'none' },
      listed: TOOLS_WITHOUT_CANVAS,
      hasCanvas: false,
    },
  ])('$name lists its tools and explains those alone', async ({ hasCanvas, listed, settings }) => {
    const server = await start(settings);
    const { greeting, tools } = await open(server);

    expect(greeting.serverInfo).toMatchObject({ name: 'nih-reporter-mcp-server', version });
    expect(tools.map((tool) => tool.name)).toEqual(listed);
    // Counts are clamped unless an operator says otherwise, so none has a maximum to read.
    expect(Object.values(maximumsIn(tools)).every((maximum) => maximum === null)).toBe(true);

    const explained = toolsNamedIn(greeting.instructions);
    expect(explained.isSubsetOf(new Set(listed))).toBe(true);
    expect(explained.has('nihreporter_dataframe_query')).toBe(hasCanvas);
    expect(greeting.instructions.includes('canvas_id')).toBe(hasCanvas);
    const analyze = tools.find((tool) => tool.name === 'nihreporter_analyze_funding');
    expect('canvas_id' in (analyze?.inputSchema.properties ?? {})).toBe(hasCanvas);

    const { exitCode, stdout } = await server.close();
    expect(exitCode).toBe(0);
    // One line for each request, and no log or banner between them.
    const lines = stdout.trimEnd().split('\n');
    expect(lines.map((line) => (JSON.parse(line) as { id: number }).id)).toEqual([1, 2]);
  });

  it('that refuses counts above their caps gives every one a maximum', async () => {
    const server = await start({ NIHREPORTER_CLAMP_LIMITS: 'false' });
    const { tools } = await open(server);
    expect(tools.map((tool) => tool.name)).toEqual(DEFAULT_TOOLS);
    expect(maximumsIn(tools)).toEqual(capsOf(DEFAULT_TOOLS));
  });

  it('has its queue to NIH and its canvas connected', async () => {
    const server = await start({ NIHREPORTER_REQUEST_INTERVAL_MS: '1000' });
    await open(server);
    const call = async (name: string, args: object) => {
      const params = { name, arguments: args };
      return (await server.request<CallResult>('tools/call', params)).structuredContent ?? {};
    };

    const analysis = await call('nihreporter_analyze_funding', {
      fact_limit: 0,
      fiscal_years: [2024],
    });
    expect(analysis).toMatchObject({
      totals: { award_years: 2, total_award_amount: 350_000 },
      staged: { rows: 2 },
    });
    const { canvas_id } = analysis.staged as { canvas_id: string };
    const sql = 'SELECT SUM(award_amount) AS dollars FROM award_years';
    expect(await call('nihreporter_dataframe_query', { canvas_id, sql })).toMatchObject({
      rows: [{ dollars: 350_000 }],
    });
    expect((await server.close()).exitCode).toBe(0);
  });

  it('ends when its client hangs up without a word', async () => {
    const server = await start();
    expect(await server.close()).toMatchObject({ exitCode: 0, stdout: '' });
  });
});

describe('a server does not start', () => {
  it.each([
    { variable: 'NIHREPORTER_CALL_DEADLINE_MS', value: 'soon' },
    { variable: 'NIHREPORTER_CALL_DEADLINE_MS', value: '9999' },
    { variable: 'NIHREPORTER_REQUEST_INTERVAL_MS', value: '999' },
    // The tool list is built before settings are checked, so these two pass through it first.
    { variable: 'NIHREPORTER_CLAMP_LIMITS', value: 'maybe' },
    { variable: 'NIHREPORTER_DATAFRAME_DROP_ENABLED', value: 'maybe' },
  ])('with $variable=$value, and says which it was', async ({ value, variable }) => {
    const { exitCode, stderr, stdout } = await (await start({ [variable]: value })).ended;
    expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: '' });
    expect(stderr.match(/NIHREPORTER_\w+/g)).toEqual([variable]);
    // The banner for an operator, and not the stack of an error nobody caught.
    expect(stderr).toContain('Configuration error');
    expect(stderr).not.toMatch(/^\s+at /m);
  });
});
