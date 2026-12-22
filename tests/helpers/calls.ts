/**
 * @fileoverview Call budgets for tests that talk to `ReporterService` directly.
 * @module tests/helpers/calls
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { vi } from 'vitest';
import { type CallBudget, createCallBudget } from '@/services/reporter/call-budget.js';
import { getReporterService } from '@/services/reporter/reporter-service.js';

/** A tool call that starts now, with the default 45 seconds. `signal` is the caller's own. */
export function openCall(signal?: AbortSignal): CallBudget {
  return createCallBudget(createMockContext(signal && { signal }));
}

/** One search of its own for each year, so that no two calls share a request. */
export function searchYear(year: number, call: CallBudget = openCall()) {
  return getReporterService().searchProjects(
    { criteria: { fiscal_years: [year] }, fields: [], limit: 25 },
    call,
  );
}

/** A tool call made earlier, with `leftMs` of its 45 seconds left. Moves the fake clock. */
export async function openCallWithTimeLeft(leftMs: number): Promise<CallBudget> {
  const call = openCall();
  await vi.advanceTimersByTimeAsync(45_000 - leftMs);
  return call;
}

/** Opens calls as a server does whose `NIHREPORTER_CALL_DEADLINE_MS` is `deadlineMs`. */
export async function openCallsWithDeadline(deadlineMs: number): Promise<typeof openCall> {
  vi.stubEnv('NIHREPORTER_CALL_DEADLINE_MS', String(deadlineMs));
  // The settings are read once per module instance, so a new deadline takes a new instance.
  vi.resetModules();
  const configured = await import('@/services/reporter/call-budget.js');
  const call = configured.createCallBudget(createMockContext());
  vi.unstubAllEnvs();
  if (call.remainingMs() !== deadlineMs) throw new Error('The configured deadline did not apply.');
  return (signal) => configured.createCallBudget(createMockContext(signal && { signal }));
}
