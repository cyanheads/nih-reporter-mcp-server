/**
 * @fileoverview A real DuckDB canvas for tests, and the faults one can meet: a write that fails, a write that
 * takes its time, and a call that runs out of it.
 * @module tests/helpers/canvas
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import {
  CanvasInstance,
  createCanvasService,
  type DataCanvas,
} from '@cyanheads/mcp-ts-core/canvas';
import { config } from '@cyanheads/mcp-ts-core/config';
import { databaseError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { getCanvas, setCanvas } from '@/services/canvas-accessor.js';
import { type FundingStore, getFundingStore } from '@/services/funding/funding-store.js';

type CanvasSettings = Partial<(typeof config)['canvas']>;

/** A host path inside an injected engine error. No answer may carry it. */
export const SECRET_PATH = '/private/tmp/mcp-canvas-Zq3xYv/9f1c/duckdb_temp_storage-0.tmp';

/** Puts a new canvas service behind `getCanvas()`. No engine starts before the first canvas is acquired. */
export function startCanvas(settings: CanvasSettings = {}): DataCanvas {
  const service = createCanvasService({
    ...config,
    // The sweeper only frees memory: an expired canvas is refused with or without it.
    canvas: { ...config.canvas, providerType: 'duckdb', sweeperIntervalMs: 0, ...settings },
  });
  if (!service) throw new Error('The canvas service did not start.');
  setCanvas(service);
  return service;
}

async function stopCanvas(): Promise<void> {
  await getCanvas()?.shutdown(createMockContext());
  setCanvas(undefined);
}

/**
 * Gives each test in the file a canvas service of its own, or the whole file one when `shared`. A test can
 * put another in its place with {@link startCanvas}.
 */
export function useCanvas({
  shared = false,
  ...settings
}: CanvasSettings & { shared?: boolean } = {}) {
  // The engine writes real tables, and a machine busy with other work takes ten times as long over them.
  vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });
  const [before, after] = shared ? [beforeAll, afterAll] : [beforeEach, afterEach];
  before(() => {
    startCanvas(settings);
  });
  after(stopCanvas);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
}

/** The store over the canvas service in place. */
export function fundingStore(): FundingStore {
  const store = getFundingStore();
  if (!store) throw new Error('This test runs without a canvas.');
  return store;
}

/** How many canvases a tenant holds. */
export function liveCanvases(ctx: Context = createMockContext()): number {
  return getCanvas()?.countForTenant(ctx) ?? 0;
}

/** Every table and view a store writes, by name. */
type Step =
  | 'award_year_ics'
  | 'award_year_ics_all'
  | 'award_years'
  | 'award_years_all'
  | 'cohort_members'
  | 'cohorts';

/** Runs `before` ahead of the `nth` write of `step` from now on. Every other write goes straight through. */
function beforeWrite(step: Step, nth: number, before: () => Promise<void> | void): void {
  let seen = 0;
  const arrive = async (name: string) => {
    if (name !== step) return;
    seen += 1;
    if (seen === nth) await before();
  };
  const { registerTable, registerView } = CanvasInstance.prototype;
  vi.spyOn(CanvasInstance.prototype, 'registerTable').mockImplementation(async function (
    this: CanvasInstance,
    ...write
  ) {
    await arrive(write[0]);
    return registerTable.apply(this, write);
  });
  vi.spyOn(CanvasInstance.prototype, 'registerView').mockImplementation(async function (
    this: CanvasInstance,
    ...write
  ) {
    await arrive(write[0]);
    return registerView.apply(this, write);
  });
}

/** Makes one write fail the way the engine does, once. */
export function failWrite(step: Step, nth = 1): void {
  beforeWrite(step, nth, () => {
    throw databaseError(`IO Error: Could not write file "${SECRET_PATH}": No space left on device`);
  });
}

/** Holds one write back. `reached` resolves when the store gets to it, and `release` lets it go on. */
export function holdWrite(step: Step, nth = 1): { reached: Promise<void>; release: () => void } {
  const reached = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  beforeWrite(step, nth, async () => {
    reached.resolve();
    await released.promise;
  });
  return { reached: reached.promise, release: released.resolve };
}

/** The names written from now on, in order. */
export function recordWrites(): string[] {
  const names: string[] = [];
  for (const method of ['registerTable', 'registerView'] as const) {
    const write = CanvasInstance.prototype[method] as (...args: unknown[]) => Promise<never>;
    vi.spyOn(CanvasInstance.prototype, method).mockImplementation(function (
      this: CanvasInstance,
      ...args: unknown[]
    ) {
      names.push(String(args[0]));
      return write.apply(this, args);
    });
  }
  return names;
}

/** The instant a test with a stopped clock starts at: in FY2027, so that no year in these tests is still open. */
export const STOPPED_AT = Date.UTC(2026, 11, 21, 15);

/**
 * Stops `Date` alone. Timers run on, and so does the engine, which reads neither. A canvas service keeps the
 * clock it was started under, so call {@link startCanvas} after this for canvases that expire by it.
 */
export function stopClock(at = STOPPED_AT): void {
  vi.useFakeTimers({ now: at, toFake: ['Date'] });
}

/** Moves the stopped clock. */
export function skip(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

/** Leaves a call that has just started with two seconds, too few for another request. */
export function spendCall(): void {
  skip(43_000);
}

/** Fakes the timers a deadline runs on, and nothing the engine waits for. */
export function holdDeadlines(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}

/** Lets the 45 seconds of every call made since {@link holdDeadlines} run out. */
export function passDeadlines(): void {
  vi.advanceTimersByTime(45_000);
}
