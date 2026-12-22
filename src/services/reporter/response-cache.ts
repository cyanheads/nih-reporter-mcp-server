/**
 * @fileoverview In-process cache of NIH RePORTER response text. It keeps text rather than parsed rows, so
 * each reader parses a copy of its own and nothing a caller changes can reach another caller.
 * @module services/reporter/response-cache
 */

import { isRecord } from '@cyanheads/mcp-ts-core/utils';

const TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 500;
const MAX_BYTES = 64 * 1024 * 1024;

/**
 * Serializes a value so that equal requests read the same: object keys sorted, undefined members dropped,
 * and arrays sorted with repeats removed, since every array NIH takes is a set.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${[...new Set(value.map(canonicalJson))].sort().join(',')}]`;
  }
  if (isRecord(value)) {
    const members = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${members.join(',')}}`;
  }
  return JSON.stringify(value);
}

interface Entry {
  expiresAt: number;
  sizeBytes: number;
  text: string;
}

/** Least-recently-used cache bounded by age, entry count, and total size. A key counts too: it holds a caller's whole search. */
export class ResponseCache {
  /** Oldest use first: a `Map` iterates in insertion order, and a hit is inserted again. */
  readonly #entries = new Map<string, Entry>();
  #totalBytes = 0;

  get(key: string): string | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#remove(key, entry);
    if (entry.expiresAt <= Date.now()) return;
    this.#insert(key, entry);
    return entry.text;
  }

  set(key: string, text: string): void {
    const previous = this.#entries.get(key);
    if (previous) this.#remove(key, previous);
    this.#insert(key, {
      expiresAt: Date.now() + TTL_MS,
      sizeBytes: Buffer.byteLength(key) + Buffer.byteLength(text),
      text,
    });
    for (const [oldestKey, oldest] of this.#entries) {
      if (this.#entries.size <= MAX_ENTRIES && this.#totalBytes <= MAX_BYTES) break;
      this.#remove(oldestKey, oldest);
    }
  }

  clear(): void {
    this.#entries.clear();
    this.#totalBytes = 0;
  }

  #insert(key: string, entry: Entry): void {
    this.#entries.set(key, entry);
    this.#totalBytes += entry.sizeBytes;
  }

  #remove(key: string, entry: Entry): void {
    this.#entries.delete(key);
    this.#totalBytes -= entry.sizeBytes;
  }
}
