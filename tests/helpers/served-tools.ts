/**
 * @fileoverview Tools behind a served MCP endpoint, for what only a registry decides: which tools are listed,
 * which can be called, and what a client gets back from the whole path of a call.
 * @module tests/helpers/served-tools
 */

import type { AnyToolDefinition } from '@cyanheads/mcp-ts-core';
import { createWorkerHandler } from '@cyanheads/mcp-ts-core/worker';
import type { ListedTool } from '../fixtures/tool-list.js';

const PROTOCOL_VERSION = '2026-07-28';

/** The answer to one tool call, successful or not. */
export interface CallResult {
  content: { text?: string; type: string }[];
  isError?: boolean;
  structuredContent?: Record<string, unknown> & {
    error?: { code: number; data?: Record<string, unknown>; message: string };
  };
}

interface Message<Result> {
  /** A refusal of the request itself, such as a tool that isn't there. */
  error?: { code: number; message: string };
  result?: Result;
}

/** Serves `tools` without a network. Requests reach the registry in this process. */
export function serveTools(tools: AnyToolDefinition[]) {
  const { fetch } = createWorkerHandler({
    name: 'nih-reporter-mcp-server',
    title: 'nih-reporter-mcp-server',
    tools,
  });

  async function send<Result>(
    method: 'tools/call' | 'tools/list',
    params: Record<string, unknown> = {},
  ): Promise<Message<Result>> {
    const waiting: Promise<unknown>[] = [];
    const response = await fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': PROTOCOL_VERSION,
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
              'io.modelcontextprotocol/protocolVersion': PROTOCOL_VERSION,
            },
          },
        }),
      }) as never,
      // The Worker serves the registry only. The fixture starts DuckDB in the host process.
      { CANVAS_PROVIDER_TYPE: 'none', LOG_LEVEL: 'emerg' } as never,
      {
        passThroughOnException() {},
        waitUntil: (work: Promise<unknown>) => waiting.push(work),
      } as never,
    );
    const body = await response.text();
    await Promise.all(waiting);
    return JSON.parse(body.match(/^data: (.*)$/m)?.[1] ?? body) as Message<Result>;
  }

  return {
    /** Calls a tool. A name the registry doesn't hold comes back as `error`. */
    call: (name: string, args: Record<string, unknown> = {}) =>
      send<CallResult>('tools/call', { name, arguments: args }),

    /** Every tool a client can call. */
    async list(): Promise<ListedTool[]> {
      const { error, result } = await send<{ tools: ListedTool[] }>('tools/list');
      if (!result) throw new Error(`tools/list failed: ${error?.message}`);
      return result.tools;
    },
  };
}
