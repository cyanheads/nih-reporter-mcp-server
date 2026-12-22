/**
 * @fileoverview Lists what a canvas holds, so that a caller can write SQL against it.
 * @module mcp-server/tools/definitions/dataframe-describe
 */

import { disabledTool, tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import type { ToolGates } from '@/config/server-config.js';
import { canvasNotFound, getFundingStore } from '@/services/funding/funding-store.js';
import { createCallBudget } from '@/services/reporter/call-budget.js';
import { cell, inline, table } from '../markdown-text.js';
import { cohortSchema, renderCohort } from './analyze-funding.tool.js';

export function buildDataframeDescribeTool({ canvasEnabled }: ToolGates) {
  const definition = tool('nihreporter_dataframe_describe', {
    description:
      'List the staged tables and their columns. Call it with the canvas_id from nihreporter_analyze_funding before writing SQL for nihreporter_dataframe_query.',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },

    input: z.object({
      canvas_id: CanvasIdSchema.describe('Canvas that nihreporter_analyze_funding returned.'),
    }),

    output: z.object({
      canvas_id: z.string().describe('Canvas described.'),
      expires_at: z
        .string()
        .describe('When the canvas expires unless it is used again, as an ISO 8601 timestamp.'),
      tables: z
        .array(
          z
            .object({
              name: z.string().describe('Name to use in SQL.'),
              description: z.string().describe('What the table holds.'),
              row_count: z.number().int().describe('Rows in the table.'),
              columns: z
                .array(
                  z
                    .object({
                      name: z.string().describe('Column name.'),
                      type: z.string().describe('DuckDB type.'),
                      description: z.string().describe('What the column holds.'),
                    })
                    .describe('One column.'),
                )
                .describe('Columns in order.'),
            })
            .describe('One table.'),
        )
        .describe('Tables on the canvas.'),
      cohorts: z
        .array(cohortSchema)
        .describe('Every cohort on the canvas, in the order they were added.'),
      uncounted_subprojects: z
        .number()
        .int()
        .describe(
          'Subprojects that were read but are left out of award_years, because the amount of a parent award on this canvas covers them.',
        ),
    }),

    errors: [
      {
        reason: 'canvas_busy',
        code: JsonRpcErrorCode.RateLimited,
        when: 'Too many calls are already waiting for the canvas.',
        retryable: true,
        recovery:
          'Other calls are writing to this canvas. Call nihreporter_dataframe_describe again in a few seconds.',
        thrownBy: 'service',
      },
      {
        reason: 'canvas_not_found',
        code: JsonRpcErrorCode.NotFound,
        severity: 'notice',
        when: 'The canvas expired or never existed.',
        recovery:
          'Run nihreporter_analyze_funding again with the same filters and fact_limit 0 to stage the rows, then use the canvas_id it returns.',
        thrownBy: 'service',
      },
      {
        reason: 'query_timeout',
        code: JsonRpcErrorCode.Timeout,
        when: 'The canvas stayed busy until the call ran out of time.',
        retryable: true,
        recovery:
          'Another call is still writing to this canvas. Call nihreporter_dataframe_describe again in a few seconds.',
        thrownBy: 'service',
      },
    ],

    async handler({ canvas_id }, ctx) {
      const store = getFundingStore();
      if (!store) throw canvasNotFound();
      const { canvasId, cohorts, expiresAt, tables, uncountedSubprojects } = await store.describe(
        canvas_id,
        createCallBudget(ctx),
      );
      return {
        canvas_id: canvasId,
        expires_at: expiresAt,
        tables,
        cohorts,
        uncounted_subprojects: uncountedSubprojects,
      };
    },

    format: ({ canvas_id, cohorts, expires_at, tables, uncounted_subprojects }) => [
      {
        type: 'text',
        text: [
          `## Canvas \`${canvas_id}\``,
          '',
          `**Expires:** ${inline(expires_at)}, unless it is used again.`,
          '',
          `**Subprojects left out of award_years:** ${uncounted_subprojects}`,
          '',
          ...(tables.length > 0 ? [] : ['**Tables:** none', '']),
          ...tables.flatMap(({ columns, description, name, row_count }) => [
            `### \`${name}\``,
            '',
            `${inline(description)} **Rows:** ${row_count}`,
            '',
            ...table(
              ['Column', 'Type', 'Description'],
              columns.map((column) => [
                `\`${column.name}\``,
                cell(column.type),
                cell(column.description),
              ]),
            ),
          ]),
          '### Cohorts',
          '',
          ...(cohorts.length > 0 ? cohorts.flatMap(renderCohort) : ['None.']),
        ].join('\n'),
      },
    ],
  });

  return canvasEnabled
    ? definition
    : disabledTool(definition, {
        reason: 'This deployment runs without a canvas, so no rows are staged.',
        hint: 'CANVAS_PROVIDER_TYPE=duckdb',
      });
}
