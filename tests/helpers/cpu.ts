/**
 * @fileoverview Processor time, for tests that hold the cost of reading a long input under a limit.
 * @module tests/helpers/cpu
 */

/**
 * Starts counting the time on this thread's processor, which no other work on the machine adds to. A fake
 * clock doesn't move it.
 *
 * @returns Reads the milliseconds counted so far.
 */
export function cpuStopwatch(): () => number {
  const before = process.threadCpuUsage();
  return () => {
    const { system, user } = process.threadCpuUsage(before);
    return (system + user) / 1000;
  };
}
