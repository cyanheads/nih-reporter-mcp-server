/**
 * @fileoverview A fake clock for tests of anything paced, retried, or timed out.
 * @module tests/helpers/fake-clock
 */

import type { McpError } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, vi } from 'vitest';

/** The instant every faked test starts at. */
export const CLOCK_START = Date.UTC(2026, 11, 21, 15);

/**
 * Fakes timers and `Date` for each test in the file, starting at {@link CLOCK_START}. Retry delays lose
 * their jitter: `withRetry` waits exactly 1,000 and then 2,000 ms.
 *
 * Call it before `useFakeNih()`. Leave it out where real I/O is in play, such as DuckDB: {@link settle}
 * can't see that work, and would run the clock past it.
 */
export function useFakeClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({ now: CLOCK_START });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
}

/** Moves the clock just far enough for `promise` to settle, then returns its value or throws its error. */
export async function settle<T>(promise: Promise<T>): Promise<T> {
  let settled = false;
  const markSettled = () => {
    settled = true;
  };
  promise.then(markSettled, markSettled);
  for (;;) {
    await vi.advanceTimersByTimeAsync(0);
    if (settled) return promise;
    if (vi.getTimerCount() === 0) throw new Error('Nothing is left on the clock to settle this.');
    await vi.advanceTimersToNextTimerAsync();
  }
}

/** The error `promise` rejects with. Attaches at once, so the rejection is never reported as unhandled. */
export function rejectionOf(promise: Promise<unknown>): Promise<McpError> {
  return promise.then(
    (value) => {
      throw new Error(`Expected a rejection, but got ${JSON.stringify(value)?.slice(0, 200)}`);
    },
    (error: McpError) => error,
  );
}
