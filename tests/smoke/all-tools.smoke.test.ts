/**
 * @fileoverview The whole tool surface at once: every deployment's definitions against the framework's own
 * linter, and a call to each of the nine tools through a served endpoint, read on both surfaces.
 * @module tests/smoke/all-tools.smoke.test
 */

import { validateDefinitions } from '@cyanheads/mcp-ts-core/linter';
import { describe, expect, it } from 'vitest';
import { buildTools } from '@/mcp-server/tools/build-tools.js';
import { fundedRow } from '../fixtures/funded-rows.js';
import { person } from '../fixtures/lookup-rows.js';
import { publicationRow } from '../fixtures/source-rows.js';
import { ALL_TOOLS, DEPLOYMENTS } from '../fixtures/tool-list.js';
import { useCanvas } from '../helpers/canvas.js';
import { useFakeNih } from '../helpers/fake-nih.js';
import { ALL_ON } from '../helpers/funding-tools.js';
import { readBack } from '../helpers/markdown.js';
import { serve } from '../helpers/nih-source.js';
import { serveTools } from '../helpers/served-tools.js';

/** `lint:mcp` finds definitions by what a file exports, and these files export builders, so it sees none of them. */
describe('the definitions', () => {
  it.each(DEPLOYMENTS)(
    'pass the linter with canvas $canvasEnabled, clamping $clampLimits, drop $dataframeDropEnabled',
    ({ listed: _listed, ...gates }) => {
      const { errors, warnings } = validateDefinitions({ tools: buildTools(gates) });
      expect({ errors, warnings }).toEqual({ errors: [], warnings: [] });
    },
  );

  it('are what the linter reads, since it objects to one that breaks a rule', () => {
    const [first, ...rest] = buildTools(ALL_ON);
    const misnamed = { ...first, name: 'no spaces allowed' };
    const { errors } = validateDefinitions({ tools: [misnamed, ...rest] });
    expect(errors.map(({ definitionName }) => definitionName)).toContain('no spaces allowed');
  });
});

/** Two years of one grant with one investigator and one article: 300 and 200 dollars. */
const GRANT = {
  core_project_num: 'R01CA950001',
  principal_investigators: [person('Wren', 'Tolliver', 901)],
};
const PROJECTS = [
  fundedRow(1001, 300, { ...GRANT, fiscal_year: 2023, project_num: '5R01CA950001-02' }),
  fundedRow(1002, 200, { ...GRANT, fiscal_year: 2024, project_num: '5R01CA950001-03' }),
];
const LINKS = [publicationRow({ applid: 1002, coreproject: 'R01CA950001', pmid: 37_000_001 })];

/** What stages both years. */
const ANALYSIS = { fact_limit: 0, fiscal_years: [2023, 2024] };

interface Call {
  /** A function when the tool needs the canvas an analysis left. */
  args: Record<string, unknown> | ((canvas_id: string) => Record<string, unknown>);
  data: object;
  text: readonly string[];
}

const CALLS: Record<(typeof ALL_TOOLS)[number], Call> = {
  nihreporter_search_projects: {
    args: { fiscal_years: [2024] },
    data: { total: 1, projects: [{ appl_id: 1002, award_amount: 200 }] },
    text: ['5R01CA950001-03', '$200'],
  },
  nihreporter_get_project: {
    // By an alias of its input, which only the registry's own argument handling knows.
    args: { core_project_num: 'R01CA950001' },
    data: {
      found: true,
      project: { appl_id: 1002 },
      totals: { award_years: 2, total_award_amount: 500 },
      publications: { pmids: [37_000_001] },
    },
    text: ['$500', '37000001'],
  },
  nihreporter_get_publication_links: {
    args: { pmids: ['37000001'] },
    data: {
      articles: [{ pmid: 37_000_001, linked: true, grants: [{ core_project_num: 'R01CA950001' }] }],
    },
    text: ['R01CA950001', 'Wren Tolliver'],
  },
  nihreporter_get_pi_portfolio: {
    args: { pi_name: 'Tolliver, Wren' },
    data: {
      status: 'resolved',
      investigator: { profile_id: 901, name: 'Wren Tolliver' },
      totals: { total_award_amount: 500 },
      publication_links: { distinct_pmids: 1 },
    },
    text: ['Wren Tolliver', '$500'],
  },
  nihreporter_analyze_funding: {
    args: ANALYSIS,
    data: {
      cohort: { complete: true, matched_rows: 2 },
      totals: { total_award_amount: 500 },
      staged: { rows: 2 },
    },
    text: ['$500', '2023', '2024'],
  },
  nihreporter_list_reference: {
    args: { topic: 'award_types', filter: 'new' },
    data: { entries: [{ code: '1', name: 'New' }], total: 1 },
    text: ['| 1 | New |'],
  },
  nihreporter_dataframe_describe: {
    args: (canvas_id) => ({ canvas_id }),
    data: {
      tables: expect.arrayContaining([
        expect.objectContaining({ name: 'award_years', row_count: 2 }),
      ]),
    },
    text: ['award_years', 'award_amount'],
  },
  nihreporter_dataframe_query: {
    args: (canvas_id) => ({
      canvas_id,
      sql: 'SELECT fiscal_year, award_amount FROM award_years ORDER BY fiscal_year',
    }),
    data: {
      rows: [
        { fiscal_year: 2023, award_amount: 300 },
        { fiscal_year: 2024, award_amount: 200 },
      ],
    },
    text: ['| 2023 | 300 |', '| 2024 | 200 |'],
  },
  nihreporter_dataframe_drop: {
    args: (canvas_id) => ({ canvas_id }),
    data: { dropped: true },
    text: ['yes'],
  },
};

describe('a call', () => {
  // The engine keeps real time, so requests go out without a wait between them.
  const nih = useFakeNih({ requestIntervalMs: 0 });
  // One canvas service for the file: serving marks the process as a Worker, in which no new one starts.
  useCanvas({ shared: true });
  const server = serveTools(buildTools(ALL_ON));

  /** Calls one tool and returns both surfaces of its answer. */
  async function answerOf(name: string, args: Record<string, unknown>) {
    const { error, result } = await server.call(name, args);
    expect(error).toBeUndefined();
    expect(result?.structuredContent?.error).toBeUndefined();
    const text = readBack(result?.content.map((block) => block.text ?? '').join('\n') ?? '');
    return { data: result?.structuredContent ?? {}, text };
  }

  it.each(ALL_TOOLS)('to %s answers on both surfaces', async (name) => {
    serve(nih, { links: LINKS, projects: PROJECTS });
    const { args, data, text } = CALLS[name];
    let given = args;
    if (typeof given === 'function') {
      const analysis = await answerOf('nihreporter_analyze_funding', ANALYSIS);
      given = given((analysis.data.staged as { canvas_id: string }).canvas_id);
    }
    const answer = await answerOf(name, given);
    expect(answer.data).toMatchObject(data);
    for (const part of text) expect(answer.text).toContain(part);
    expect(nih.requests.length > 0).toBe(name !== 'nihreporter_list_reference');
  });
});
