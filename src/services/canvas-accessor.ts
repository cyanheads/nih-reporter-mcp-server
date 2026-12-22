/**
 * @fileoverview Holds the canvas that `setup()` receives, since the framework doesn't put it on `Context`.
 * @module services/canvas-accessor
 */

import type { DataCanvas } from '@cyanheads/mcp-ts-core/canvas';

let current: DataCanvas | undefined;

/** Call it in `setup()` with `core.canvas`. */
export function setCanvas(canvas: DataCanvas | undefined): void {
  current = canvas;
}

/** The canvas, or undefined when the deployment runs without one. */
export function getCanvas(): DataCanvas | undefined {
  return current;
}
