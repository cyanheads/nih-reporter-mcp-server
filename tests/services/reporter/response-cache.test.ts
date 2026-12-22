/**
 * @fileoverview The bounds of the response cache, and which requests count as the same one.
 * @module tests/services/reporter/response-cache.test
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalJson, ResponseCache } from '@/services/reporter/response-cache.js';
import { useFakeClock } from '../../helpers/fake-clock.js';

useFakeClock();

let cache: ResponseCache;
beforeEach(() => {
  cache = new ResponseCache();
});

const MEGABYTE = 1_000_000;

/** Fills the cache with one-character answers under `k0`, `k1`, and so on. */
const fill = (count: number) => {
  for (let index = 0; index < count; index++) cache.set(`k${index}`, 'x');
};

/** Which of `keys` the cache still holds. Reading one counts as using it. */
const held = (...keys: string[]) => keys.filter((key) => cache.get(key) !== undefined);

describe('lifetime', () => {
  it('returns an answer for an hour and not a millisecond more', () => {
    cache.set('k', 'answer');
    vi.advanceTimersByTime(3_599_999);
    expect(cache.get('k')).toBe('answer');
    vi.advanceTimersByTime(1);
    expect(cache.get('k')).toBeUndefined();
  });

  it('counts the hour from when the answer was stored, however often it is read', () => {
    cache.set('k', 'answer');
    vi.advanceTimersByTime(1_800_000);
    expect(cache.get('k')).toBe('answer');
    vi.advanceTimersByTime(1_800_000);
    expect(cache.get('k')).toBeUndefined();
  });

  it('starts a new hour when the answer is stored again', () => {
    cache.set('k', 'old');
    vi.advanceTimersByTime(3_000_000);
    cache.set('k', 'new');
    vi.advanceTimersByTime(3_000_000);
    expect(cache.get('k')).toBe('new');
  });
});

describe('entry bound', () => {
  it('holds 500 answers', () => {
    fill(500);
    expect(held('k0', 'k499')).toEqual(['k0', 'k499']);
  });

  it('drops the oldest for the 501st', () => {
    fill(501);
    expect(held('k0', 'k1', 'k500')).toEqual(['k1', 'k500']);
  });

  it('drops the least recently used, not the first stored', () => {
    fill(500);
    cache.get('k0');
    cache.set('one more', 'x');
    expect(held('k0', 'k1', 'one more')).toEqual(['k0', 'one more']);
  });

  it('counts storing an answer again as using it, and as one entry', () => {
    fill(500);
    cache.set('k0', 'y');
    expect(held('k1')).toEqual(['k1']);
    cache.set('one more', 'x');
    expect(held('k0', 'k2', 'k3')).toEqual(['k0', 'k3']);
  });
});

describe('size bound', () => {
  it('drops the least recently used once the text passes 64 MB', () => {
    const answer = 'x'.repeat(15 * MEGABYTE);
    for (const key of ['a', 'b', 'c', 'd']) cache.set(key, answer);
    expect(held('a', 'b', 'c', 'd')).toEqual(['a', 'b', 'c', 'd']);
    cache.set('e', answer);
    expect(held('a', 'b', 'c', 'd', 'e')).toEqual(['b', 'c', 'd', 'e']);
  });

  it('drops as many as it takes', () => {
    const answer = 'x'.repeat(15 * MEGABYTE);
    for (const key of ['a', 'b', 'c', 'd']) cache.set(key, answer);
    cache.set('e', 'x'.repeat(40 * MEGABYTE));
    expect(held('a', 'b', 'c', 'd', 'e')).toEqual(['d', 'e']);
  });

  it('measures bytes, not characters', () => {
    const answer = 'é'.repeat(15 * MEGABYTE);
    for (const key of ['a', 'b', 'c']) cache.set(key, answer);
    expect(held('a', 'b', 'c')).toEqual(['b', 'c']);
  });

  it('counts the request an answer is kept under, which can be longer than the answer', () => {
    const keys = ['a', 'b', 'c', 'd', 'e'].map((letter) => letter.repeat(15 * MEGABYTE));
    for (const key of keys) cache.set(key, 'x');
    expect(held(...keys)).toEqual(keys.slice(1));
  });

  it('stops counting an answer that was replaced, expired, or cleared', () => {
    const answer = 'x'.repeat(30 * MEGABYTE);
    cache.set('replaced', answer);
    cache.set('replaced', 'x');
    cache.set('expired', answer);
    vi.advanceTimersByTime(3_600_000);
    expect(held('expired')).toEqual([]);
    cache.set('a', answer);
    cache.set('b', answer);
    expect(held('a', 'b')).toEqual(['a', 'b']);
    cache.clear();
    expect(held('a', 'b')).toEqual([]);
    cache.set('c', answer);
    cache.set('d', answer);
    expect(held('c', 'd')).toEqual(['c', 'd']);
  });
});

describe('canonicalJson', () => {
  it.each([
    ['key order', { a: 1, b: 2 }, { b: 2, a: 1 }],
    ['array order', { ids: [3, 1, 2] }, { ids: [1, 2, 3] }],
    ['repeats', ['NCI', 'NIA', 'NCI'], ['NIA', 'NCI']],
    ['an undefined member', { a: 1, b: undefined }, { a: 1 }],
    [
      'the order of nested keys and arrays',
      { criteria: { pi_names: [{ first_name: 'A', last_name: 'B' }, { last_name: 'C' }] } },
      { criteria: { pi_names: [{ last_name: 'C' }, { last_name: 'B', first_name: 'A' }] } },
    ],
  ])('ignores %s', (_, one, other) => {
    expect(canonicalJson(one)).toBe(canonicalJson(other));
  });

  it.each([
    ['a number and its text', { a: 1 }, { a: '1' }],
    ['null and a missing member', { a: null }, {}],
    ['false and a missing member', { exclude_subprojects: false }, {}],
    ['one value and a list of it', { a: 'x' }, { a: ['x'] }],
    ['the same value under another key', { min_amount: 5 }, { max_amount: 5 }],
    ['two values and one value holding a comma', ['a', 'b'], ['a,b']],
    ['a list and a longer one', { ids: [1, 2] }, { ids: [1, 2, 3] }],
  ])('tells apart %s', (_, one, other) => {
    expect(canonicalJson(one)).not.toBe(canonicalJson(other));
  });

  it('writes plain JSON', () => {
    expect(canonicalJson({ b: ['z', 'a'], a: { d: null, c: true } })).toBe(
      '{"a":{"c":true,"d":null},"b":["a","z"]}',
    );
  });
});
