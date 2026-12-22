/**
 * @fileoverview The time one tool call has to answer, shared by every request it makes.
 * @module services/reporter/call-budget
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import { getServerConfig } from '@/config/server-config.js';

/** One tool call's context and its remaining time. */
export interface CallBudget {
  readonly ctx: Context;
  remainingMs(): number;
  /** Aborts when the caller cancels or the deadline passes. `ctx.signal` tells the two apart. */
  readonly signal: AbortSignal;
}

/** Starts the clock. Call it first in a handler, so that everything after it is charged to the budget. */
export function createCallBudget(ctx: Context): CallBudget {
  const { callDeadlineMs } = getServerConfig();
  const endsAt = Date.now() + callDeadlineMs;
  const deadline = new AbortController();
  // Not AbortSignal.timeout(): fake timers can't drive it, and it can fail under Bun's stdio transport.
  setTimeout(() => {
    deadline.abort(new DOMException('The tool call ran out of time.', 'TimeoutError'));
  }, callDeadlineMs).unref();
  return {
    ctx,
    remainingMs: () => Math.max(0, endsAt - Date.now()),
    signal: AbortSignal.any([ctx.signal, deadline.signal]),
  };
}
