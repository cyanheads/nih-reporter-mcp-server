/**
 * @fileoverview The time one tool call has, and how its signal ends.
 * @module tests/services/reporter/call-budget.test
 */

import { describe, expect, it, vi } from 'vitest';
import { openCall, openCallsWithDeadline } from '../../helpers/calls.js';
import { useFakeClock } from '../../helpers/fake-clock.js';

useFakeClock();

describe('createCallBudget', () => {
  it('starts with 45 seconds and counts down to zero', () => {
    const call = openCall();
    expect(call.remainingMs()).toBe(45_000);
    vi.advanceTimersByTime(12_000);
    expect(call.remainingMs()).toBe(33_000);
    vi.advanceTimersByTime(60_000);
    expect(call.remainingMs()).toBe(0);
  });

  it('takes the configured deadline', async () => {
    const openLongCall = await openCallsWithDeadline(300_000);
    const call = openLongCall();
    vi.advanceTimersByTime(299_999);
    expect(call.remainingMs()).toBe(1);
    expect(call.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(call.signal.aborted).toBe(true);
  });

  it('aborts its own signal at the deadline and leaves the caller’s alone', () => {
    const call = openCall();
    vi.advanceTimersByTime(44_999);
    expect(call.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(call.signal.aborted).toBe(true);
    expect(call.ctx.signal.aborted).toBe(false);
  });

  it('aborts when the caller cancels', () => {
    const caller = new AbortController();
    const call = openCall(caller.signal);
    expect(call.signal.aborted).toBe(false);
    caller.abort();
    expect(call.signal.aborted).toBe(true);
    expect(call.ctx.signal.aborted).toBe(true);
  });

  it('is already aborted for a caller who cancelled first', () => {
    expect(openCall(AbortSignal.abort()).signal.aborted).toBe(true);
  });
});
