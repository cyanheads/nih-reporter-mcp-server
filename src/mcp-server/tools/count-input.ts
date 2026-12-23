/**
 * @fileoverview Count inputs, which serve a value above their cap at the cap. The same schema enforces the
 * cap instead when `NIHREPORTER_CLAMP_LIMITS` is off, and then `apply` finds nothing to cut.
 * @module mcp-server/tools/count-input
 */

import { type Context, z } from '@cyanheads/mcp-ts-core';
import { ATTR_MCP_TOOL_NAME, createCounter } from '@cyanheads/mcp-ts-core/utils';
import type { ToolGates } from '@/config/server-config.js';
import type { clampedSchema } from './input-notes.js';

/** One count that was cut to its cap. */
export type Clamped = z.infer<typeof clampedSchema>[number];

let clampedInputs: ReturnType<typeof createCounter> | undefined;

/** Creates the counter on the first clamp, well after telemetry has started. */
function countClamp(tool: string, input: string): void {
  clampedInputs ??= createCounter(
    'nihreporter.input.clamped',
    'Count inputs above their cap that were served at the cap',
    '{inputs}',
  );
  clampedInputs.add(1, { [ATTR_MCP_TOOL_NAME]: tool, 'nihreporter.input.name': input });
}

/**
 * Defines one count input. `description` is the input's own text; what happens above the cap is added to it.
 *
 * @param opts - `min` is 1 unless given.
 */
export function countInput(opts: {
  cap: number;
  default: number;
  description: string;
  min?: number;
  name: string;
}) {
  const { cap, default: fallback, description, min = 1, name } = opts;
  // Not `.int()`: it refuses a number past the safe range, such as 1e20, before the clamp can serve it.
  const count = z.number().refine(Number.isInteger, 'Expected a whole number.').min(min);
  return {
    schema: ({ clampLimits }: Pick<ToolGates, 'clampLimits'>) =>
      (clampLimits ? count : count.max(cap))
        .meta({ type: 'integer' })
        .default(fallback)
        .describe(
          clampLimits
            ? `${description} A value above ${cap} is served as ${cap}.`
            : `${description} At most ${cap}.`,
        ),

    /**
     * The count to use. A cut one is logged and counted, and is the one entry of `clamped`, which the tool reports.
     *
     * @param operatorCap - A lower cap that is known only once the server runs.
     */
    apply(
      value: number,
      ctx: Context,
      tool: string,
      operatorCap = cap,
    ): { clamped: Clamped[]; value: number } {
      const applied = Math.min(cap, operatorCap);
      if (value <= applied) return { value, clamped: [] };
      ctx.log.info('Count above its cap served at the cap', {
        tool,
        input: name,
        requested: value,
        applied,
      });
      countClamp(tool, name);
      return { value: applied, clamped: [{ input: name, requested: value, applied }] };
    },
  };
}
