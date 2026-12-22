/**
 * @fileoverview Deletes a canvas before it expires, for deployments that turn it on.
 * @module mcp-server/tools/definitions/dataframe-drop
 */

import { disabledTool, tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import type { ToolGates } from '@/config/server-config.js';
import { getFundingStore } from '@/services/funding/funding-store.js';

export function buildDataframeDropTool({ canvasEnabled, dataframeDropEnabled }: ToolGates) {
  const definition = tool('nihreporter_dataframe_drop', {
    description:
      'Delete a canvas before it expires, with every table and cohort on it. This frees its place for another one.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },

    input: z.object({
      canvas_id: CanvasIdSchema.describe('Canvas that nihreporter_analyze_funding returned.'),
    }),

    output: z.object({
      dropped: z
        .boolean()
        .describe('True when the canvas was deleted, false when it was already gone.'),
    }),

    async handler({ canvas_id }, ctx) {
      return { dropped: (await getFundingStore()?.drop(canvas_id, ctx)) ?? false };
    },

    format: ({ dropped }) => [
      {
        type: 'text',
        text: `**Dropped:** ${dropped ? 'yes' : 'no, the canvas was already gone'}`,
      },
    ],
  });

  if (!canvasEnabled) {
    return disabledTool(definition, {
      reason: 'This deployment runs without a canvas, so there is nothing to delete.',
      hint: 'CANVAS_PROVIDER_TYPE=duckdb',
    });
  }
  return dataframeDropEnabled
    ? definition
    : disabledTool(definition, {
        reason: 'Deleting a canvas is turned off. Canvases expire by themselves.',
        hint: 'NIHREPORTER_DATAFRAME_DROP_ENABLED=true',
      });
}
