/**
 * @fileoverview Runs one read-only SELECT over the award-years staged on a canvas.
 * @module mcp-server/tools/definitions/dataframe-query
 */

import { disabledTool, tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { config } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import type { ToolGates } from '@/config/server-config.js';
import { canvasNotFound, getFundingStore } from '@/services/funding/funding-store.js';
import { createCallBudget } from '@/services/reporter/call-budget.js';
import { countInput } from '../count-input.js';
import { clampedSchema, renderClamped, renderNotice } from '../input-notes.js';
import { LINE_BREAK } from '../markdown-text.js';

const NAME = 'nihreporter_dataframe_query';

const rowLimitInput = countInput({
  name: 'row_limit',
  default: 100,
  cap: 10_000,
  description: 'Most rows to return.',
});

/** Reasons that share one way out: the statement is of a kind this tool doesn't run. */
const REFUSALS = {
  non_select_statement: "The SQL isn't a SELECT, or can't be parsed.",
  sql_read_only: 'The SQL names a file or writes something.',
  denied_function: 'The SQL calls a function that reads files, settings, or SQL from text.',
  denied_function_in_plan: 'Running the SQL would read a file.',
  plan_operator_not_allowed: 'Running the SQL takes an operation outside read-only queries.',
  multi_statement: 'The SQL holds more than one statement.',
  system_catalog_access: 'The SQL names a system catalog, or something spelled like one.',
} as const;

const refusal = <const Reason extends keyof typeof REFUSALS>(reason: Reason) => ({
  reason,
  code: JsonRpcErrorCode.ValidationError as const,
  severity: 'notice' as const,
  when: REFUSALS[reason],
  recovery: `Send one read-only SELECT over the staged tables with ${NAME}.`,
  thrownBy: 'service' as const,
});

/**
 * A value of a result, whole: unlike award text, its spacing and line breaks can be what was asked for. A null
 * can come from the query itself, so it isn't said to be missing at NIH.
 */
function valueCell(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.split(LINE_BREAK).map(escapeMarkdownInline).join('<br>');
}

export function buildDataframeQueryTool(gates: ToolGates) {
  const definition = tool(NAME, {
    description:
      'Run a read-only SELECT over the staged tables, in DuckDB SQL. Get table and column names from nihreporter_dataframe_describe first. SUM(award_amount) over award_years counts each dollar once across every cohort on the canvas. For one of several cohorts, call nihreporter_analyze_funding with its filters and this canvas_id. BIGINT results such as COUNT(*) arrive as strings.',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },

    input: z.object({
      canvas_id: CanvasIdSchema.describe('Canvas that nihreporter_analyze_funding returned.'),
      sql: z
        .string()
        .min(1)
        .describe(
          'One SELECT, which may use joins, aggregates, window functions, and WITH. Name every computed column with AS.',
        ),
      row_limit: rowLimitInput.schema(gates),
    }),

    output: z.object({
      columns: z
        .array(z.string().describe('One column.'))
        .describe(
          'Columns in the order selected, which are the keys of each row. A name selected twice comes back a second time as name:1.',
        ),
      rows: z
        .array(z.record(z.string(), z.unknown()).describe('One row, keyed by column.'))
        .describe('Result rows.'),
      row_count: z.number().int().describe('Rows returned.'),
      truncated: z
        .boolean()
        .describe('True when the query has more rows than row_limit let through.'),
    }),

    enrichment: {
      clamped: clampedSchema,
      notice: z.string().optional().describe('What to know before using this result.'),
    },
    enrichmentTrailer: {
      clamped: { render: renderClamped },
      notice: { render: renderNotice },
    },

    errors: [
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
        reason: 'missing_table',
        code: JsonRpcErrorCode.NotFound,
        severity: 'notice',
        when: 'The SQL names a table that is not staged.',
        recovery:
          'List the staged tables with nihreporter_dataframe_describe and use one of those names.',
        thrownBy: 'service',
      },
      {
        reason: 'invalid_sql',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'The SELECT names a column or function that is not there, or is otherwise malformed.',
        recovery:
          'Fix the part of the SQL the message names. nihreporter_dataframe_describe lists columns and types.',
        thrownBy: 'service',
      },
      {
        reason: 'sql_execution_error',
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
        when: 'The SELECT fails on the rows it reads, needs too much memory, or returns too much to send.',
        recovery:
          'Fix the expression the message names, or filter out the rows that break it, then call nihreporter_dataframe_query again.',
        thrownBy: 'service',
      },
      refusal('non_select_statement'),
      refusal('sql_read_only'),
      refusal('denied_function'),
      refusal('denied_function_in_plan'),
      refusal('plan_operator_not_allowed'),
      refusal('multi_statement'),
      refusal('system_catalog_access'),
      {
        reason: 'query_timeout',
        code: JsonRpcErrorCode.Timeout,
        when: 'The query was still running when the call ran out of time.',
        recovery:
          'Filter or aggregate before joining, then call nihreporter_dataframe_query again.',
        thrownBy: 'service',
      },
    ],

    async handler({ canvas_id, row_limit, sql }, ctx) {
      const call = createCallBudget(ctx);
      // An operator can lower what the canvas returns at once, which no schema built before startup can know.
      const { clamped, value: limit } = rowLimitInput.apply(
        row_limit,
        ctx,
        NAME,
        config.canvas.defaultRowLimit,
      );
      ctx.enrich({ clamped: clamped ? [clamped] : [] });

      const store = getFundingStore();
      if (!store) throw canvasNotFound();
      const { columns, rows, truncated, unfinished } = await store.query(
        canvas_id,
        sql,
        limit,
        call,
      );

      const notices = unfinished.map(
        ({ cohort_id, matched_rows, read_rows }) =>
          `Cohort ${cohort_id} is unfinished (${read_rows} of ${matched_rows} rows read), so sums over it are partial. Finish it with nihreporter_analyze_funding, its filters, and this canvas_id.`,
      );
      if (truncated) {
        notices.push(
          `Only the first ${limit} rows are here. Aggregate in the SQL, or page with ORDER BY, LIMIT, and OFFSET.`,
        );
      }
      if (notices.length > 0) ctx.enrich.notice(notices.join(' '));
      return { columns, rows, row_count: rows.length, truncated };
    },

    format: ({ columns: selected, row_count, rows, truncated }) => {
      const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
      // Order comes from the columns: an object lists a key like "2024" ahead of the others.
      const columns = [...new Set([...selected, ...Object.keys(rows[0] ?? {})])];
      return [
        {
          type: 'text',
          text: [
            `**Rows:** ${row_count}. **Truncated:** ${truncated ? 'yes, more rows match' : 'no'}.`,
            '',
            line(columns.map(valueCell)),
            line(columns.map(() => '---')),
            ...rows.map((row) => line(columns.map((column) => valueCell(row[column])))),
          ].join('\n'),
        },
      ];
    },
  });

  return gates.canvasEnabled
    ? definition
    : disabledTool(definition, {
        reason: 'This deployment runs without a canvas, so no rows are staged.',
        hint: 'CANVAS_PROVIDER_TYPE=duckdb',
      });
}
