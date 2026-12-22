/**
 * @fileoverview Deleting a canvas: what goes, what a second try says, and whose canvas it has to be.
 * @module tests/mcp-server/tools/definitions/dataframe-drop.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { setCanvas } from '@/services/canvas-accessor.js';
import { liveCanvases, startCanvas, useCanvas } from '../../../helpers/canvas.js';
import { buildFundingTools, describeCanvas, failureOf } from '../../../helpers/funding-tools.js';
import { stageSmallCanvas } from '../../../helpers/staged-canvas.js';

useCanvas();
const tools = buildFundingTools();

async function drop(canvas_id: string, tenantId = 'default') {
  const { content, structuredContent } = await runToolContract(
    tools.drop,
    { canvas_id },
    { context: { tenantId } },
  );
  return { content, structuredContent };
}

const DROPPED = {
  content: [{ type: 'text', text: '**Dropped:** yes' }],
  structuredContent: { dropped: true },
};
const GONE = {
  content: [{ type: 'text', text: '**Dropped:** no, the canvas was already gone' }],
  structuredContent: { dropped: false },
};

describe('dropping a canvas', () => {
  it('deletes it once, frees its place, and is no error the second time', async () => {
    startCanvas({ maxCanvasesPerTenant: 1 });
    const canvas_id = await stageSmallCanvas();
    expect(await drop(canvas_id)).toEqual(DROPPED);
    expect(liveCanvases()).toBe(0);
    expect((await failureOf(tools.describe, { canvas_id })).data.reason).toBe('canvas_not_found');
    expect(await drop(canvas_id)).toEqual(GONE);
    // The one place there is can be taken again.
    await stageSmallCanvas();
  });

  it("leaves another tenant's canvas alone, and does not say that it exists", async () => {
    const canvas_id = await stageSmallCanvas();
    expect(await drop(canvas_id, 'another-tenant')).toEqual(GONE);
    expect((await describeCanvas(canvas_id)).cohorts).toHaveLength(1);
  });

  it('finds nothing where no canvas came up', async () => {
    setCanvas(undefined);
    expect(await drop('AAAAAAAAAA')).toEqual(GONE);
  });
});
