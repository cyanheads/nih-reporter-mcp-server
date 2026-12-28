/**
 * @fileoverview Every tool against seeded random input, over a source whose own text is hostile. Each tool is
 * fuzzed twice: with inputs drawn from its schema, nearly all of which it refuses, and with inputs steered
 * towards acceptance, which have to get as far as NIH or the canvas. Every answer is rendered and read.
 * @module tests/fuzz/all-tools.fuzz.test
 */

import { type AnyToolDefinition, z } from '@cyanheads/mcp-ts-core';
import { invalidParams } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { fuzzTool } from '@cyanheads/mcp-ts-core/testing/fuzz';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTools } from '@/mcp-server/tools/build-tools.js';
import { HOSTILE_LINKS, HOSTILE_ROWS } from '../fixtures/hostile-rows.js';
import { ALL_TOOLS } from '../fixtures/tool-list.js';
import { useCanvas } from '../helpers/canvas.js';
import { useFakeNih } from '../helpers/fake-nih.js';
import { ALL_ON } from '../helpers/funding-tools.js';
import { missingFrom } from '../helpers/lookup-tools.js';
import { stageSmallCanvas } from '../helpers/staged-canvas.js';

// The engine keeps real time, so requests go out without a wait between them.
const nih = useFakeNih({ requestIntervalMs: 0 });
useCanvas({ shared: true });
// Longer than any call may take, so that a busy machine never reads as a tool that hangs.
const CALL_TIMEOUT_MS = 60_000;
vi.setConfig({ testTimeout: 600_000 });

const SEED = 20_261_222;

type ToolName = (typeof ALL_TOOLS)[number];
type Result = Awaited<ReturnType<typeof runToolContract>>;

const TOOLS = new Map<string, AnyToolDefinition>(
  buildTools(ALL_ON).map((tool) => [tool.name, tool]),
);

/** A copy of a definition with some of its parts replaced. A spread would lose what `tool()` attaches unseen. */
function withParts(tool: AnyToolDefinition, parts: Partial<AnyToolDefinition>): AnyToolDefinition {
  return Object.defineProperties(
    {},
    {
      ...Object.getOwnPropertyDescriptors(tool),
      ...Object.fromEntries(
        Object.entries(parts).map(([key, value]) => [key, { enumerable: true, value }]),
      ),
    },
  ) as AnyToolDefinition;
}

/**
 * The tool as `fuzzTool` is given it, which by itself never renders an answer. Each call goes through the whole
 * contract instead: the tool's own argument parsing, its output schema, and `format()`. What the handler throws
 * comes out as it was thrown, and a broken output or render as a crash.
 *
 * @param input - What to draw inputs from. The tool's own schema still judges them.
 */
function rendering(tool: AnyToolDefinition, answers: Result[], input = tool.input) {
  return withParts(tool, {
    enrichment: undefined,
    input,
    async handler(given: Record<string, unknown>, { signal }: { signal: AbortSignal }) {
      let output: unknown;
      let thrown: { error: unknown } | undefined;
      const watched = withParts(tool, {
        async handler(...call: Parameters<AnyToolDefinition['handler']>) {
          try {
            output = await tool.handler(...call);
            return output;
          } catch (error) {
            thrown = { error };
            throw error;
          }
        },
      } as Partial<AnyToolDefinition>);
      const result = await runToolContract(watched, given as never, { context: { signal } });
      if (thrown) throw thrown.error;
      if (output === undefined) throw invalidParams('The tool refused these arguments.');
      if (result.isError) throw new Error(`The answer broke: ${JSON.stringify(result.content)}`);
      answers.push(result);
      return output;
    },
  } as Partial<AnyToolDefinition>);
}

/** Table rows that don't have as many cells as their header, which is what an unescaped pipe or line break does. */
function brokenRowsIn({ content }: Result): string[] {
  const text = content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
  const cellCount = (line: string) => line.replace(/\\./g, '').split('|').length;
  let header = '';
  return text.split('\n').filter((line) => {
    if (!line.startsWith('|')) {
      header = '';
      return false;
    }
    header ||= line;
    return cellCount(line) !== cellCount(header) || !line.endsWith('|');
  });
}

/** Fuzzes one tool and returns its answers, each of them already checked. */
async function fuzz(
  name: string,
  { input, numRuns }: { input?: z.ZodObject; numRuns: number },
): Promise<Result[]> {
  const tool = TOOLS.get(name);
  if (!tool) throw new Error(`There is no tool ${name}.`);
  const answers: Result[] = [];
  const report = await fuzzTool(rendering(tool, answers, input), {
    numAdversarial: 60,
    numRuns,
    seed: SEED,
    timeout: CALL_TIMEOUT_MS,
  });
  expect(report.crashes).toEqual([]);
  expect(report.leaks).toEqual([]);
  expect(report.prototypePollution).toBe(false);
  for (const answer of answers) {
    expect(missingFrom(answer)).toEqual([]);
    expect(brokenRowsIn(answer)).toEqual([]);
  }
  return answers;
}

beforeEach(() => {
  // The same rows for any criteria, since random ones match nothing.
  nih.projects(HOSTILE_ROWS);
  nih.publications(HOSTILE_LINKS);
});

describe('inputs drawn from its own schema', () => {
  it.each(ALL_TOOLS)('never crash %s', async (name) => {
    await fuzz(name, { numRuns: 100 });
  });
});

/** One of these, or now and then any text at all. */
const oneOf = (first: string, ...others: string[]) =>
  z.union([z.enum([first, ...others]), z.enum([first, ...others]), z.string()]);
const some = <Item extends z.ZodType>(item: Item) => z.array(item).max(3).optional();
/** From nothing to well above every cap. */
const count = z.number().int().min(0).max(1200).optional();

const FILTERS = {
  text: oneOf('base editing', '"tidal rhythm" AND NOT retina', 'cancer not breast').optional(),
  multiyear_only: z.boolean().optional(),
  fiscal_years: some(z.number().int().min(1985).max(2030)),
  agencies: some(z.enum(['NCI', 'NIH', 'CA', 'National Cancer Institute', 'ZZZ'])),
  activity_codes: some(oneOf('R01', 'p30', 'Z9Z')),
  org_names: some(z.string()),
  opportunity_numbers: some(
    oneOf('PAR—21—035', 'PA-20-185 (Parent R01)', 'RFA-CA-21-001 and PAR 21-035'),
  ),
  award_amount_min: z.number().int().min(0).max(5).optional(),
  award_amount_max: z.number().int().min(5).max(1_000_000).optional(),
};

/** What to draw inputs from, by what is asked. `canvasId` is a canvas with seven rows on it. */
const STEERED: {
  reaches: 'nih' | 'canvas' | 'its own tables';
  shape(canvasId: string): z.ZodRawShape;
  tool: ToolName;
  what: string;
}[] = [
  {
    tool: 'nihreporter_search_projects',
    what: 'searches',
    reaches: 'nih',
    shape: () => ({
      ...FILTERS,
      pi_name: oneOf('Tolliver, Wren', 'Wren Tolliver').optional(),
      include_subprojects: z.boolean(),
      include: some(z.enum(['abstract', 'spending_categories', 'program_officers'])),
      sort: z.enum(['appl_id', 'award_amount', 'fiscal_year']).optional(),
      limit: count,
      offset: z.number().int().min(0).max(200).optional(),
    }),
  },
  {
    tool: 'nihreporter_get_project',
    what: 'projects',
    reaches: 'nih',
    shape: () => ({
      project: oneOf(
        'R01CA900001',
        '5R01CA900001-03',
        '13000001',
        'HHSN261201200001C',
        'r01 ca 900001',
      ),
      include_subprojects: z.boolean(),
      include_publications: z.boolean(),
      publication_limit: count,
      subproject_limit: count,
    }),
  },
  {
    tool: 'nihreporter_get_publication_links',
    what: 'projects',
    reaches: 'nih',
    shape: () => ({
      projects: z
        .array(oneOf('R01CA900001', '13000002', '75N93099D00001', '1'))
        .min(1)
        .max(12),
      limit: count,
      offset: z.number().int().min(0).max(10_001).optional(),
    }),
  },
  {
    tool: 'nihreporter_get_publication_links',
    what: 'articles',
    reaches: 'nih',
    shape: () => ({
      pmids: z
        .array(oneOf('38100001', 'PMID: 38100002', '7'))
        .min(1)
        .max(5),
    }),
  },
  {
    tool: 'nihreporter_get_pi_portfolio',
    what: 'names',
    reaches: 'nih',
    shape: () => ({
      pi_name: oneOf('Tolliver, Wren', 'Tolliver', 'tolliver wren', 'a', 'script'),
      org_name: z.string().optional(),
      candidate_limit: count,
      candidate_offset: count,
      project_limit: count,
    }),
  },
  {
    tool: 'nihreporter_get_pi_portfolio',
    what: 'profile ids',
    reaches: 'nih',
    shape: () => ({ pi_profile_id: z.number().int().min(500).max(1020), project_limit: count }),
  },
  {
    tool: 'nihreporter_analyze_funding',
    what: 'cohorts',
    reaches: 'nih',
    shape: (canvasId) => ({
      ...FILTERS,
      group_by: some(
        z.enum(['fiscal_year', 'funding_ic', 'organization', 'study_section', 'activity_code']),
      ),
      group_limit: count,
      group_offset: count,
      fact_limit: count,
      canvas_id: z.enum([canvasId, '']).optional(),
    }),
  },
  {
    tool: 'nihreporter_list_reference',
    what: 'topics',
    reaches: 'its own tables',
    shape: () => ({
      topic: z.enum(['ics', 'activity_codes', 'spending_categories', 'states', 'text_search']),
      filter: oneOf('cancer', 'national institute', 'wa', 'New-York', '???').optional(),
      limit: count,
      offset: z.number().int().min(0).max(400).optional(),
    }),
  },
  {
    tool: 'nihreporter_dataframe_describe',
    what: 'canvases',
    reaches: 'canvas',
    shape: (canvasId) => ({ canvas_id: oneOf(canvasId, 'AAAAAAAAAA') }),
  },
  {
    tool: 'nihreporter_dataframe_query',
    what: 'statements',
    reaches: 'canvas',
    shape: (canvasId) => ({
      canvas_id: z.enum([canvasId]),
      sql: oneOf(
        'SELECT * FROM award_years',
        'SELECT fiscal_year AS "2024", SUM(award_amount) AS "a|b" FROM award_years GROUP BY 1',
        "SELECT '| one' || chr(10) || '# two' AS \"line\nbreak\", NULL AS nothing",
        'SELECT [1, 2] AS list, {a: 1} AS struct, 1.5::DECIMAL(4, 2) AS price',
        'SELECT COUNT(*) AS n FROM award_years WHERE org_name IS NULL',
        'SELECT CAST(org_name AS INTEGER) AS n FROM award_years',
        "SELECT * FROM read_csv('/etc/passwd')",
        "COPY award_years TO '/tmp/award_years.csv'",
        'SELECT 1; DROP TABLE award_years',
        'SELECT * FROM duckdb_settings()',
        'SELECT * FROM missing_table',
      ),
      row_limit: count,
    }),
  },
  {
    tool: 'nihreporter_dataframe_drop',
    what: 'canvases',
    reaches: 'canvas',
    shape: (canvasId) => ({ canvas_id: oneOf(canvasId, 'AAAAAAAAAA') }),
  },
];

/** Whether an answer holds something that only the canvas could give. */
function isFromCanvas({ structuredContent }: Result): boolean {
  const { dropped, rows, tables } = structuredContent as {
    dropped?: boolean;
    rows?: unknown[];
    tables?: unknown[];
  };
  return dropped === true || Boolean(rows?.length) || Boolean(tables?.length);
}

describe('inputs a tool can take', () => {
  it.each(STEERED)('are answered or refused by $tool: $what', async ({ reaches, shape, tool }) => {
    const input = z.object(shape(await stageSmallCanvas()));
    const answers = await fuzz(tool, { input, numRuns: 80 });
    // Far below what each gets, and far above what a tool that refuses everything would.
    expect(answers.length).toBeGreaterThanOrEqual(10);
    expect(nih.requests.length > 0).toBe(reaches === 'nih');
    if (reaches === 'canvas') expect(answers.some(isFromCanvas)).toBe(true);
  });

  it('are drawn for every tool', () => {
    expect(new Set(STEERED.map(({ tool }) => tool))).toEqual(new Set(ALL_TOOLS));
  });
});
