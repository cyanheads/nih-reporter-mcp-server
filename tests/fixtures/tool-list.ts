/**
 * @fileoverview What a client is meant to see of the whole server: every tool in order, the ones each switch
 * hides, and the cap of every count input. Written out by hand, so that a tool that goes missing shows.
 * @module tests/fixtures/tool-list
 */

import type { ToolGates } from '@/config/server-config.js';

/** Every tool, in the order a client lists them. */
export const ALL_TOOLS = [
  'nihreporter_search_projects',
  'nihreporter_get_project',
  'nihreporter_get_publication_links',
  'nihreporter_get_pi_portfolio',
  'nihreporter_analyze_funding',
  'nihreporter_list_reference',
  'nihreporter_dataframe_describe',
  'nihreporter_dataframe_query',
  'nihreporter_dataframe_drop',
] as const;

/** The list of a server nobody configured. */
export const DEFAULT_TOOLS = ALL_TOOLS.slice(0, 8);

/** The list of a server without a canvas, whatever the other switches say. */
export const TOOLS_WITHOUT_CANVAS = ALL_TOOLS.slice(0, 6);

/** Every setting of the three switches, and the tools a client can call under it. */
export const DEPLOYMENTS: readonly (ToolGates & { listed: readonly string[] })[] = [
  { canvasEnabled: true, clampLimits: true, dataframeDropEnabled: true, listed: ALL_TOOLS },
  { canvasEnabled: true, clampLimits: false, dataframeDropEnabled: true, listed: ALL_TOOLS },
  { canvasEnabled: true, clampLimits: true, dataframeDropEnabled: false, listed: DEFAULT_TOOLS },
  { canvasEnabled: true, clampLimits: false, dataframeDropEnabled: false, listed: DEFAULT_TOOLS },
  ...[true, false].flatMap((clampLimits) =>
    [true, false].map((dataframeDropEnabled) => ({
      canvasEnabled: false,
      clampLimits,
      dataframeDropEnabled,
      listed: TOOLS_WITHOUT_CANVAS,
    })),
  ),
];

/** The cap of every count input, by `tool.input`. */
export const COUNT_CAPS: Readonly<Record<string, number>> = {
  'nihreporter_search_projects.limit': 500,
  'nihreporter_get_project.subproject_limit': 500,
  'nihreporter_get_project.publication_limit': 500,
  'nihreporter_get_publication_links.limit': 500,
  'nihreporter_get_pi_portfolio.candidate_limit': 100,
  'nihreporter_get_pi_portfolio.project_limit': 500,
  'nihreporter_analyze_funding.group_limit': 500,
  'nihreporter_analyze_funding.fact_limit': 500,
  'nihreporter_list_reference.limit': 500,
  'nihreporter_dataframe_query.row_limit': 10_000,
};

/** One tool as `tools/list` returns it. */
export interface ListedTool {
  description: string;
  inputSchema: { properties: Record<string, { maximum?: number }> };
  name: string;
}

/** The maximum a client reads for each count input. Null when the schema gives none. */
export function maximumsIn(tools: readonly ListedTool[]): Record<string, number | null> {
  return Object.fromEntries(
    tools.flatMap(({ inputSchema, name }) =>
      Object.entries(inputSchema.properties)
        .filter(([input]) => `${name}.${input}` in COUNT_CAPS)
        .map(([input, schema]) => [`${name}.${input}`, schema.maximum ?? null]),
    ),
  );
}

/** The caps of the tools named, which is what {@link maximumsIn} finds when counts are refused. */
export function capsOf(names: readonly string[]): Record<string, number> {
  return Object.fromEntries(
    Object.entries(COUNT_CAPS).filter(([key]) => names.includes(key.split('.')[0] ?? '')),
  );
}
