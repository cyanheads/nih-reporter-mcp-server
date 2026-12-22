/**
 * @fileoverview The funding analysis and the three dataframe tools, called the way a client calls them: through
 * argument parsing, output validation, and `format()`.
 * @module tests/helpers/funding-tools
 */

import type { z } from '@cyanheads/mcp-ts-core';
import { type MockContextOptions, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import type { ToolGates } from '@/config/server-config.js';
import type { Clamped } from '@/mcp-server/tools/count-input.js';
import { buildAnalyzeFundingTool } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { buildDataframeDescribeTool } from '@/mcp-server/tools/definitions/dataframe-describe.tool.js';
import { buildDataframeDropTool } from '@/mcp-server/tools/definitions/dataframe-drop.tool.js';
import { buildDataframeQueryTool } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import type { UnmatchedValue } from '@/mcp-server/tools/project-filters.js';
import type { CodeResolution } from '@/services/codes/code-resolver.js';
import type { SourceProject } from '../fixtures/source-rows.js';
import { type NihResponder, pageOf } from './fake-nih.js';
import { readBack } from './markdown.js';

/** A deployment with everything on. */
export const ALL_ON: ToolGates = {
  canvasEnabled: true,
  clampLimits: true,
  dataframeDropEnabled: true,
};

/** Both clamp modes, for `describe.each`. */
export const CLAMP_MODES = [
  { mode: 'clamping counts', clampLimits: true },
  { mode: 'refusing counts above the cap', clampLimits: false },
] as const;

export function buildFundingTools(gates: Partial<ToolGates> = {}) {
  const all = { ...ALL_ON, ...gates };
  return {
    analyze: buildAnalyzeFundingTool(all),
    describe: buildDataframeDescribeTool(all),
    drop: buildDataframeDropTool(all),
    query: buildDataframeQueryTool(all),
  };
}

export type FundingTools = ReturnType<typeof buildFundingTools>;

/** What a failed call returns under `structuredContent.error`. */
export interface ToolError {
  code: number;
  data: Record<string, unknown> & { reason?: string; recovery?: { hint: string } };
  message: string;
}

/** The text a client that ignores `structuredContent` gets. */
interface Rendered {
  /** `content[]`, with Markdown escapes taken out so that it can be compared with the values. */
  text: string;
}

export type Analysis = Rendered &
  z.output<FundingTools['analyze']['output']> & {
    clamped: Clamped[];
    code_resolution: CodeResolution[];
    notice?: string;
    unmatched_values: UnmatchedValue[] | null;
  };
export type Description = Rendered & z.output<FundingTools['describe']['output']>;
export type Result = Rendered &
  z.output<FundingTools['query']['output']> & { clamped: Clamped[]; notice?: string };

type AnyTool = FundingTools[keyof FundingTools];
type InputOf<Tool extends AnyTool> = z.input<Tool['input']>;

async function send(tool: AnyTool, input: object, context: MockContextOptions = {}) {
  const { content, structuredContent } = await runToolContract(tool, input as never, { context });
  const blocks = content.map((block) => (block.type === 'text' ? block.text : ''));
  const { error, ...answer } = structuredContent as { error?: ToolError };
  return { answer: { ...answer, text: readBack(blocks.join('\n')) }, error };
}

/** An answer. A call that fails instead throws, naming the reason. */
async function answerOf<Answer>(tool: AnyTool, input: object, context?: MockContextOptions) {
  const { answer, error } = await send(tool, input, context);
  if (error) throw new Error(`${tool.name} failed: ${error.data?.reason} ${error.message}`);
  return answer as Answer;
}

const standard = buildFundingTools();

export function analyze(
  input: InputOf<FundingTools['analyze']>,
  { context, tools = standard }: { context?: MockContextOptions; tools?: FundingTools } = {},
): Promise<Analysis> {
  return answerOf(tools.analyze, input, context);
}

export function describeCanvas(
  canvas_id: string,
  context?: MockContextOptions,
): Promise<Description> {
  return answerOf(standard.describe, { canvas_id }, context);
}

export function runSql(
  canvas_id: string,
  sql: string,
  row_limit?: number,
  { query }: Pick<FundingTools, 'query'> = standard,
): Promise<Result> {
  return answerOf(query, { canvas_id, sql, ...(row_limit && { row_limit }) });
}

/** The rows of a query, for a test that only asks what the canvas holds. */
export async function rowsOf(canvas_id: string, sql: string): Promise<Record<string, unknown>[]> {
  return (await runSql(canvas_id, sql)).rows;
}

/** The error a call ends in, with the text beside it. A call that succeeds throws. */
export async function failureOf<Tool extends AnyTool>(
  tool: Tool,
  input: InputOf<Tool>,
  context?: MockContextOptions,
): Promise<ToolError & Rendered> {
  const { answer, error } = await send(tool, input, context);
  if (!error) throw new Error(`${tool.name} answered: ${JSON.stringify(answer).slice(0, 300)}`);
  return { ...error, text: answer.text };
}

/** The canvas an analysis staged its rows on. */
export function canvasOf({ staged }: Analysis): string {
  if (!staged) throw new Error('Nothing was staged.');
  return staged.canvas_id;
}

/**
 * Serves a set of rows by what a search asks for: its text, or without one its first fiscal year. A search
 * for anything else fails the test.
 */
export function servedBy(sets: Record<string, readonly SourceProject[]>): NihResponder {
  return (request) => {
    const { advanced_text_search, fiscal_years } = request.body.criteria as {
      advanced_text_search?: { search_text: string };
      fiscal_years?: number[];
    };
    const key = advanced_text_search?.search_text ?? String(fiscal_years?.[0]);
    const rows = sets[key];
    if (!rows) throw new Error(`This test serves no rows for "${key}".`);
    return pageOf(rows, request);
  };
}
