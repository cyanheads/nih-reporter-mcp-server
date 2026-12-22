/**
 * @fileoverview Server settings read from the environment, and the switches that shape the tool list.
 * @module config/server-config
 */

import { z } from '@cyanheads/mcp-ts-core';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';

const ServerConfigSchema = z.object({
  requestIntervalMs: z.coerce
    .number()
    .int()
    .min(1000)
    .max(60_000)
    .default(1100)
    .describe('Milliseconds between request starts. NIH asks for at most one request a second.'),
  callDeadlineMs: z.coerce
    .number()
    .int()
    .min(10_000)
    .max(300_000)
    .default(45_000)
    .describe('Total milliseconds one tool call may take, queue time and retries included.'),
  clampLimits: z
    .stringbool()
    .default(true)
    .describe('Serve an oversized count at its cap instead of rejecting it.'),
  dataframeDropEnabled: z
    .stringbool()
    .default(false)
    .describe('Register the tool that deletes a canvas.'),
});

/** Settings that apply to the whole process. */
export type ServerConfig = z.infer<typeof ServerConfigSchema>;

/** Switches that decide which tools are registered and what their schemas advertise. */
export interface ToolGates {
  canvasEnabled: boolean;
  clampLimits: boolean;
  dataframeDropEnabled: boolean;
}

const ENV_NAMES = {
  requestIntervalMs: 'NIHREPORTER_REQUEST_INTERVAL_MS',
  callDeadlineMs: 'NIHREPORTER_CALL_DEADLINE_MS',
  clampLimits: 'NIHREPORTER_CLAMP_LIMITS',
  dataframeDropEnabled: 'NIHREPORTER_DATAFRAME_DROP_ENABLED',
} as const;

const CANVAS_PROVIDER = 'CANVAS_PROVIDER_TYPE';

/** Any value passes here. The framework validates it when `createApp()` starts. */
const CanvasProviderSchema = z.string().default('duckdb');

/** An invalid switch reads as its default here, so that `getServerConfig()` is what reports it. */
const ToolGateSchema = z.object({
  canvasProvider: CanvasProviderSchema,
  clampLimits: ServerConfigSchema.shape.clampLimits.catch(true),
  dataframeDropEnabled: ServerConfigSchema.shape.dataframeDropEnabled.catch(false),
});

let cached: ServerConfig | undefined;

/**
 * Parses the environment on first use and keeps the result.
 *
 * @throws {McpError} `ConfigurationError` naming each invalid variable.
 */
export function getServerConfig(): ServerConfig {
  cached ??= parseEnvConfig(ServerConfigSchema, ENV_NAMES);
  return cached;
}

/** Reads the switches that shape the tool list. It never throws, so definitions can be built before startup. */
export function readToolGates(): ToolGates {
  const { canvasProvider, ...switches } = parseEnvConfig(ToolGateSchema, {
    canvasProvider: CANVAS_PROVIDER,
    clampLimits: ENV_NAMES.clampLimits,
    dataframeDropEnabled: ENV_NAMES.dataframeDropEnabled,
  });
  return { ...switches, canvasEnabled: canvasProvider !== 'none' };
}

/**
 * What this server sets where the framework's default doesn't fit. DuckDB ships with it, so the canvas is on.
 * A full canvas of 100,000 rows works in half of 256 MB, and a server shared by many callers holds many canvases.
 */
const CANVAS_DEFAULTS = {
  [CANVAS_PROVIDER]: 'duckdb',
  CANVAS_DEFAULT_MEMORY_LIMIT_MB: '256',
} as const;

/** Fills in the canvas variables the operator left unset. Call it before `createApp()`, which reads them. */
export function applyCanvasDefaults(): void {
  for (const [variable, value] of Object.entries(CANVAS_DEFAULTS)) {
    process.env[variable] = parseEnvConfig(z.object({ value: z.string().default(value) }), {
      value: variable,
    }).value;
  }
}
