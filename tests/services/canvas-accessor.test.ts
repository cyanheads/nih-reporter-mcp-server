/**
 * @fileoverview The canvas that setup hands over, and the store that goes with it.
 * @module tests/services/canvas-accessor.test
 */

import { afterEach, expect, it } from 'vitest';
import { getCanvas, setCanvas } from '@/services/canvas-accessor.js';
import { getFundingStore } from '@/services/funding/funding-store.js';
import { startCanvas } from '../helpers/canvas.js';

afterEach(() => {
  setCanvas(undefined);
});

it('holds no canvas until one is set, and none after it is taken back', () => {
  expect(getCanvas()).toBeUndefined();
  expect(getFundingStore()).toBeUndefined();
  const service = startCanvas();
  expect(getCanvas()).toBe(service);
  setCanvas(undefined);
  expect(getCanvas()).toBeUndefined();
  expect(getFundingStore()).toBeUndefined();
});

it('gives every call on one canvas the same store, since the store holds the locks', () => {
  startCanvas();
  const store = getFundingStore();
  expect(store).toBeDefined();
  expect(getFundingStore()).toBe(store);
  startCanvas();
  expect(getFundingStore()).not.toBe(store);
});
