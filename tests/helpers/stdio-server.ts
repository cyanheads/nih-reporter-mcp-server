/**
 * @fileoverview The server as a client starts it: `src/index.ts` in a process of its own, spoken to over stdio.
 * It runs in an empty directory with nothing in its environment but what a test gives it, so that a
 * developer's `.env` and shell can't change what starts, and without a network.
 * @module tests/helpers/stdio-server
 */

import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterEach } from 'vitest';

const ENTRY = fileURLToPath(new URL('../../src/index.ts', import.meta.url));
const OFFLINE = fileURLToPath(new URL('./offline-fetch.ts', import.meta.url));

/**
 * Bun, whichever runtime the tests run under: it reads the `@/` alias and the TypeScript behind `.js` imports,
 * and Node reads neither. The build that Node could run may be missing or half rewritten during a test run.
 */
const RUNTIME = process.versions.bun ? process.execPath : 'bun';

interface Message {
  error?: { code: number; message: string };
  id?: number;
  jsonrpc: '2.0';
  method?: string;
  result?: Record<string, unknown>;
}

/** How a process ended and all it wrote. */
export interface Ending {
  /** Null when a signal ended it. */
  exitCode: number | null;
  stderr: string;
  stdout: string;
}

export interface StdioServer {
  /** Hangs up, as a client does by closing the server's stdin, and waits for the process to end. */
  close(): Promise<Ending>;
  /** Waits for the process to end by itself. */
  ended: Promise<Ending>;
  notify(method: string): void;
  /** Sends a request and returns its result. It rejects when the server refuses it or ends first. */
  request<Result>(method: string, params?: Record<string, unknown>): Promise<Result>;
}

const running = new Map<ChildProcess, { directory: string; ended: Promise<Ending> }>();

/** Ends what a test left running and removes its directory. */
async function cleanUp(): Promise<void> {
  for (const [child, { directory, ended }] of running) {
    child.kill('SIGKILL');
    await ended;
    await rm(directory, { force: true, recursive: true });
  }
  running.clear();
}

/** Starts a server with `settings` for its environment. It is stopped when the test ends. */
async function start(settings: Record<string, string> = {}): Promise<StdioServer> {
  const directory = await mkdtemp(join(tmpdir(), 'nih-reporter-stdio-'));
  const child = spawn(RUNTIME, ['--preload', OFFLINE, ENTRY], {
    cwd: directory,
    env: {
      HOME: directory,
      LOGS_DIR: join(directory, 'logs'),
      PATH: process.env.PATH,
      TMPDIR: directory,
      ...settings,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  // A server that refuses to start closes the pipe while a request is on its way.
  child.stdin.on('error', () => {});
  const ended = new Promise<Ending>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (exitCode) => resolve({ exitCode, stderr, stdout }));
  });
  running.set(child, { directory, ended });

  const waiting = new Map<number, PromiseWithResolvers<Message>>();
  createInterface({ input: child.stdout }).on('line', (line) => {
    // What isn't JSON is for the test to find in `stdout`.
    if (!line.startsWith('{')) return;
    const message = JSON.parse(line) as Message;
    if (message.id !== undefined) waiting.get(message.id)?.resolve(message);
  });
  const send = (message: object) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

  let lastId = 0;
  return {
    close() {
      child.stdin.end();
      return ended;
    },
    ended,
    notify(method) {
      send({ method });
    },
    async request<Result>(method: string, params: Record<string, unknown> = {}) {
      const id = ++lastId;
      const answer = Promise.withResolvers<Message>();
      waiting.set(id, answer);
      send({ id, method, params });
      const reply = await Promise.race([answer.promise, ended]);
      if ('stdout' in reply) {
        throw new Error(`The server ended (${reply.exitCode}) before ${method}:\n${reply.stderr}`);
      }
      if (!reply.result) throw new Error(`${method} was refused: ${reply.error?.message}`);
      return reply.result as Result;
    },
  };
}

/** Gives a file servers to start, each stopped and swept up after its test. */
export function useStdioServers(): typeof start {
  afterEach(cleanUp);
  return start;
}
