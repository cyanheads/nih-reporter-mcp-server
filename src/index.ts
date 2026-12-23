#!/usr/bin/env node
/**
 * @fileoverview nih-reporter-mcp-server MCP server entry point.
 * @module index
 */

import { createApp } from '@cyanheads/mcp-ts-core';
import { applyCanvasDefaults, getServerConfig, readToolGates } from '@/config/server-config.js';
import { serverInstructions } from '@/mcp-server/server-instructions.js';
import { buildTools } from '@/mcp-server/tools/build-tools.js';
import { setCanvas } from '@/services/canvas-accessor.js';
import {
  disposeReporterService,
  initReporterService,
} from '@/services/reporter/reporter-service.js';

// createApp() reads the canvas variables this writes, so it comes first.
applyCanvasDefaults();
const gates = readToolGates();

await createApp({
  name: 'nih-reporter-mcp-server',
  title: 'nih-reporter-mcp-server',
  tools: buildTools(gates),
  skills: 'skills',
  // No tool asks the caller for input mid-call, so any instance can serve any request.
  sessionMode: 'stateless',
  // Sends nothing unless the user sets MCP_USAGE_REPORTING=true.
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  instructions: serverInstructions(gates),
  setup(core) {
    initReporterService(getServerConfig());
    setCanvas(core.canvas);
  },
  // The request queue holds a timer and any calls still waiting for NIH.
  teardown() {
    disposeReporterService();
  },
});
