/**
 * @fileoverview The four lookup tools called the way a client calls them: through argument parsing, output
 * validation, and `format()`. Every answer is checked on the way for a value that its text leaves out.
 * @module tests/helpers/lookup-tools
 */

import type { z } from '@cyanheads/mcp-ts-core';
import { type MockContextOptions, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect } from 'vitest';
import type { ToolGates } from '@/config/server-config.js';
import type { Clamped } from '@/mcp-server/tools/count-input.js';
import { buildGetPiPortfolioTool } from '@/mcp-server/tools/definitions/get-pi-portfolio.tool.js';
import { buildGetProjectTool } from '@/mcp-server/tools/definitions/get-project.tool.js';
import { buildGetPublicationLinksTool } from '@/mcp-server/tools/definitions/get-publication-links.tool.js';
import { buildSearchProjectsTool } from '@/mcp-server/tools/definitions/search-projects.tool.js';
import type { AppliedFilter, UnmatchedValue } from '@/mcp-server/tools/project-filters.js';
import type { CodeResolution } from '@/services/codes/code-resolver.js';
import { settle } from './fake-clock.js';
import type { ToolError } from './funding-tools.js';
import { leavesOf, withValueAt } from './leaves.js';
import { textOf } from './markdown.js';

const GATES: ToolGates = { canvasEnabled: true, clampLimits: true, dataframeDropEnabled: false };

/** The four tools of one deployment. */
export function buildLookupTools(gates: Partial<ToolGates> = {}) {
  const all = { ...GATES, ...gates };
  return {
    getProject: buildGetProjectTool(all),
    links: buildGetPublicationLinksTool(all),
    portfolio: buildGetPiPortfolioTool(all),
    search: buildSearchProjectsTool(all),
  };
}

type LookupTools = ReturnType<typeof buildLookupTools>;
export type LookupTool = LookupTools[keyof LookupTools];
type InputOf<Tool extends LookupTool> = z.input<Tool['input']>;

/** The deployment with counts clamped, which is the default. */
export const TOOLS = buildLookupTools();

/** Both clamp modes, for `describe.each`. */
export const MODES = [
  { mode: 'clamping counts', tools: TOOLS, clamps: true },
  {
    mode: 'refusing counts above the cap',
    tools: buildLookupTools({ clampLimits: false }),
    clamps: false,
  },
] as const;

interface Notes {
  applied_filters: AppliedFilter[];
  clamped: Clamped[];
  code_resolution: CodeResolution[];
  notice?: string;
  unmatched_values: UnmatchedValue[] | null;
}

/** An answer, with the text a client that ignores `structuredContent` gets, its Markdown escapes taken out. */
export type Answer<Tool extends LookupTool, Noted extends keyof Notes> = Pick<Notes, Noted> &
  z.output<Tool['output']> & { text: string };

/** What a failed call returns, with the text beside it. */
export type Failure = ToolError & { text: string };

type ContractResult = Awaited<ReturnType<typeof runToolContract>>;

const grouped = new Intl.NumberFormat('en-US');

/** The ways a value may be written. A run of spaces reads as one. */
function readingsOf(value: number | string): string[] {
  return typeof value === 'number'
    ? [String(value), `$${grouped.format(value)}`]
    : [value.replace(/\s+/g, ' ').trim()];
}

/** The values of `structuredContent` that its text leaves out, by path. */
export function missingFrom({ content, structuredContent }: ContractResult): string[] {
  const text = textOf({ content });
  // Most values stand alone in a table cell, where a set finds them without another pass over the text.
  const words = new Set(text.split(/\s+/));
  // The text mostly follows the order of the values, so the search goes on from the last one found.
  let last = 0;
  const isShown = (value: number | string) => {
    const readings = readingsOf(value);
    return (
      readings.some((reading) => words.has(reading)) ||
      readings.some((reading) => {
        const next = text.indexOf(reading, last);
        const found = next === -1 ? text.indexOf(reading) : next;
        if (found !== -1) last = found;
        return found !== -1;
      })
    );
  };
  return leavesOf(structuredContent).flatMap(({ name, value }) => {
    if (typeof value !== 'string' && typeof value !== 'number') return [];
    const parts = typeof value === 'string' ? value.split('\n') : [value];
    return parts.every(isShown) ? [] : `${name}: ${value}`;
  });
}

/**
 * The values whose change leaves the text as it was, by path. It finds what {@link missingFrom} can't: a
 * boolean, or a number that the text happens to hold somewhere else.
 */
export function silentIn(tool: LookupTool, output: unknown): string[] {
  const format = tool.format as (value: unknown) => { text: string }[];
  const write = (value: unknown) =>
    format(value)
      .map(({ text }) => text)
      .join('\n');
  const before = write(output);
  return leavesOf(output)
    .filter(({ value }) => value !== null)
    .filter(({ path, value }) => {
      const other =
        typeof value === 'boolean' ? !value : typeof value === 'number' ? value + 7 : `${value}Q`;
      return write(withValueAt(output, path, other)) === before;
    })
    .map(({ name }) => name);
}

async function send(tool: LookupTool, input: object, context: MockContextOptions = {}) {
  const result = await settle(runToolContract(tool, input as never, { context }));
  const { error, ...answer } = result.structuredContent as { error?: ToolError };
  return { answer, error, result, text: textOf(result) };
}

/** An answer. A call that fails instead throws, naming the reason, and so does one whose text lacks a value. */
async function answerOf<T>(tool: LookupTool, input: object): Promise<T> {
  const { answer, error, result, text } = await send(tool, input);
  if (error) throw new Error(`${tool.name} failed: ${error.data?.reason} ${error.message}`);
  expect(missingFrom(result)).toEqual([]);
  return { ...answer, text } as T;
}

export type SearchAnswer = Answer<
  LookupTools['search'],
  'applied_filters' | 'clamped' | 'code_resolution' | 'notice' | 'unmatched_values'
>;

export function search(input: InputOf<LookupTools['search']>): Promise<SearchAnswer> {
  return answerOf(TOOLS.search, input);
}

export type ProjectAnswer = Answer<LookupTools['getProject'], 'clamped' | 'notice'>;

export function getProject(
  project: string,
  options: Omit<InputOf<LookupTools['getProject']>, 'project'> = {},
): Promise<ProjectAnswer> {
  return answerOf(TOOLS.getProject, { project, ...options });
}

export type LinksAnswer = Answer<LookupTools['links'], 'clamped' | 'notice'>;

export function getLinks(input: InputOf<LookupTools['links']>): Promise<LinksAnswer> {
  return answerOf(TOOLS.links, input);
}

/**
 * Sends `deferred` back until a call leaves nothing, and returns every answer. Fails a walk that needs more
 * than `most` calls.
 */
export async function followDeferred(
  entries: string[],
  most: number,
  send: (left: string[]) => Promise<LinksAnswer>,
): Promise<LinksAnswer[]> {
  const answers: LinksAnswer[] = [];
  for (let left = entries; left.length > 0; left = answers.at(-1)?.deferred ?? []) {
    expect(answers.length).toBeLessThan(most);
    answers.push(await send(left));
  }
  return answers;
}

export type PortfolioAnswer = Answer<LookupTools['portfolio'], 'clamped'>;

export function getPortfolio(input: InputOf<LookupTools['portfolio']>): Promise<PortfolioAnswer> {
  return answerOf(TOOLS.portfolio, input);
}

/** The error a call ends in. A call that succeeds throws. */
export async function failureOf<Tool extends LookupTool>(
  tool: Tool,
  input: InputOf<Tool>,
  context?: MockContextOptions,
): Promise<Failure> {
  const { answer, error, text } = await send(tool, input, context);
  if (!error) throw new Error(`${tool.name} answered: ${JSON.stringify(answer).slice(0, 300)}`);
  return { ...error, text };
}
