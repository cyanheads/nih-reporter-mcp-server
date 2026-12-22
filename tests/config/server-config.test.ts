/**
 * @fileoverview The server's environment variables: defaults, bounds, strict switches, and the canvas defaults.
 * @module tests/config/server-config.test
 */

import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyCanvasDefaults, readToolGates } from '@/config/server-config.js';

const VARIABLES = [
  'CANVAS_DEFAULT_MEMORY_LIMIT_MB',
  'CANVAS_PROVIDER_TYPE',
  'NIHREPORTER_CALL_DEADLINE_MS',
  'NIHREPORTER_CLAMP_LIMITS',
  'NIHREPORTER_DATAFRAME_DROP_ENABLED',
  'NIHREPORTER_REQUEST_INTERVAL_MS',
] as const;

type Environment = Partial<Record<(typeof VARIABLES)[number], string>>;

const setEnvironment = (environment: Environment) => {
  for (const [name, value] of Object.entries(environment)) vi.stubEnv(name, value);
};

/** `getServerConfig()` keeps its first result, so each reading takes a new instance of the module. */
const readConfig = async (environment: Environment = {}) => {
  setEnvironment(environment);
  vi.resetModules();
  const { getServerConfig } = await import('@/config/server-config.js');
  return getServerConfig();
};

const configError = async (environment: Environment) => {
  const error = await readConfig(environment).catch((thrown: unknown) => thrown);
  if (!(error instanceof McpError)) throw new Error('Expected the configuration to be refused.');
  return error;
};

// The first read loads a developer's own `.env`. Done here, it can't undo what a test unsets.
beforeAll(() => {
  readToolGates();
});

beforeEach(() => {
  for (const name of VARIABLES) vi.stubEnv(name, undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const DEFAULTS = {
  callDeadlineMs: 45_000,
  clampLimits: true,
  dataframeDropEnabled: false,
  requestIntervalMs: 1100,
};

/** `${user_config.value}`, spelled so that nobody takes it for a template string missing its backticks. */
const UNFILLED_PLACEHOLDER = '\u0024{user_config.value}';

/** Every way to say nothing: blank, spaces, and a placeholder that an installer never filled in. */
const NOTHING: [string, string][] = [
  ['an empty value', ''],
  ['a blank value', '   '],
  ['an unfilled placeholder', UNFILLED_PLACEHOLDER],
];

describe('getServerConfig', () => {
  it('needs nothing set', async () => {
    expect(await readConfig()).toEqual(DEFAULTS);
  });

  it.each(NOTHING)('reads %s as unset', async (_, value) => {
    expect(
      await readConfig({
        NIHREPORTER_CALL_DEADLINE_MS: value,
        NIHREPORTER_CLAMP_LIMITS: value,
        NIHREPORTER_DATAFRAME_DROP_ENABLED: value,
        NIHREPORTER_REQUEST_INTERVAL_MS: value,
      }),
    ).toEqual(DEFAULTS);
  });

  it.each([
    ['NIHREPORTER_REQUEST_INTERVAL_MS', 'requestIntervalMs', 1000],
    ['NIHREPORTER_REQUEST_INTERVAL_MS', 'requestIntervalMs', 60_000],
    ['NIHREPORTER_CALL_DEADLINE_MS', 'callDeadlineMs', 10_000],
    ['NIHREPORTER_CALL_DEADLINE_MS', 'callDeadlineMs', 300_000],
  ] as const)('accepts %s at the bound for %s, %i', async (variable, setting, value) => {
    expect((await readConfig({ [variable]: String(value) }))[setting]).toBe(value);
  });

  it.each([
    ['NIHREPORTER_REQUEST_INTERVAL_MS', '999'],
    ['NIHREPORTER_REQUEST_INTERVAL_MS', '60001'],
    ['NIHREPORTER_REQUEST_INTERVAL_MS', '1100.5'],
    ['NIHREPORTER_REQUEST_INTERVAL_MS', 'fast'],
    ['NIHREPORTER_CALL_DEADLINE_MS', '9999'],
    ['NIHREPORTER_CALL_DEADLINE_MS', '300001'],
    ['NIHREPORTER_CALL_DEADLINE_MS', '45000.5'],
    ['NIHREPORTER_CALL_DEADLINE_MS', '45s'],
    ['NIHREPORTER_CLAMP_LIMITS', 'maybe'],
    ['NIHREPORTER_DATAFRAME_DROP_ENABLED', 'maybe'],
  ] as const)('refuses %s=%s by name', async (variable, value) => {
    const error = await configError({ [variable]: value });
    expect(error.code).toBe(JsonRpcErrorCode.ConfigurationError);
    expect(error.message).toContain(variable);
  });

  it('names every bad variable at once', async () => {
    const { message } = await configError({
      NIHREPORTER_CALL_DEADLINE_MS: '1',
      NIHREPORTER_CLAMP_LIMITS: 'maybe',
    });
    expect(message).toContain('NIHREPORTER_CALL_DEADLINE_MS');
    expect(message).toContain('NIHREPORTER_CLAMP_LIMITS');
  });

  it.each([
    ['false', false],
    ['FALSE', false],
    ['0', false],
    ['no', false],
    ['off', false],
    ['true', true],
    ['1', true],
    ['yes', true],
  ])('reads a switch set to %s as %s', async (value, expected) => {
    expect(
      await readConfig({
        NIHREPORTER_CLAMP_LIMITS: value,
        NIHREPORTER_DATAFRAME_DROP_ENABLED: value,
      }),
    ).toMatchObject({ clampLimits: expected, dataframeDropEnabled: expected });
  });
});

describe('readToolGates', () => {
  it('has the canvas on, limits clamped, and no drop tool by default', () => {
    expect(readToolGates()).toEqual({
      canvasEnabled: true,
      clampLimits: true,
      dataframeDropEnabled: false,
    });
  });

  it('reads each switch', () => {
    setEnvironment({
      NIHREPORTER_CLAMP_LIMITS: 'false',
      NIHREPORTER_DATAFRAME_DROP_ENABLED: 'true',
    });
    expect(readToolGates()).toMatchObject({ clampLimits: false, dataframeDropEnabled: true });
  });

  it('falls back to the defaults on values that getServerConfig() refuses', () => {
    setEnvironment({
      CANVAS_PROVIDER_TYPE: 'no-such-provider',
      NIHREPORTER_CALL_DEADLINE_MS: 'soon',
      NIHREPORTER_CLAMP_LIMITS: 'maybe',
      NIHREPORTER_DATAFRAME_DROP_ENABLED: 'maybe',
      NIHREPORTER_REQUEST_INTERVAL_MS: '-1',
    });
    expect(readToolGates()).toEqual({
      canvasEnabled: true,
      clampLimits: true,
      dataframeDropEnabled: false,
    });
  });

  it('follows the environment from one call to the next', () => {
    expect(readToolGates().canvasEnabled).toBe(true);
    setEnvironment({ CANVAS_PROVIDER_TYPE: 'none' });
    expect(readToolGates().canvasEnabled).toBe(false);
  });

  it.each([...NOTHING, ['the default provider', 'duckdb'], ['an unknown provider', 'sqlite']])(
    'has the canvas on for %s',
    (_, value) => {
      setEnvironment({ CANVAS_PROVIDER_TYPE: value });
      expect(readToolGates().canvasEnabled).toBe(true);
    },
  );
});

describe('applyCanvasDefaults', () => {
  it('chooses DuckDB when no provider is set', () => {
    applyCanvasDefaults();
    expect(process.env.CANVAS_PROVIDER_TYPE).toBe('duckdb');
  });

  it.each(NOTHING)('chooses DuckDB over %s', (_, value) => {
    setEnvironment({ CANVAS_PROVIDER_TYPE: value });
    applyCanvasDefaults();
    expect(process.env.CANVAS_PROVIDER_TYPE).toBe('duckdb');
  });

  it.each(['none', 'duckdb', 'sqlite'])('keeps a provider set to %s', (value) => {
    setEnvironment({ CANVAS_PROVIDER_TYPE: value });
    applyCanvasDefaults();
    expect(process.env.CANVAS_PROVIDER_TYPE).toBe(value);
  });

  it.each(NOTHING)('lowers the memory of a canvas to 256 MB over %s', (_, value) => {
    setEnvironment({ CANVAS_DEFAULT_MEMORY_LIMIT_MB: value });
    applyCanvasDefaults();
    expect(process.env.CANVAS_DEFAULT_MEMORY_LIMIT_MB).toBe('256');
  });

  it('keeps the memory the operator chose', () => {
    setEnvironment({ CANVAS_DEFAULT_MEMORY_LIMIT_MB: '2048' });
    applyCanvasDefaults();
    expect(process.env.CANVAS_DEFAULT_MEMORY_LIMIT_MB).toBe('2048');
  });

  it('leaves the canvas off for readToolGates() when it was turned off', () => {
    setEnvironment({ CANVAS_PROVIDER_TYPE: 'none' });
    applyCanvasDefaults();
    expect(readToolGates().canvasEnabled).toBe(false);
  });
});
