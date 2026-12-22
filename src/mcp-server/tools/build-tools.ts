/**
 * @fileoverview The server's tool list, in the order a client sees it.
 * @module mcp-server/tools/build-tools
 */

import type { ToolGates } from '@/config/server-config.js';
import { buildAnalyzeFundingTool } from './definitions/analyze-funding.tool.js';
import { buildDataframeDescribeTool } from './definitions/dataframe-describe.tool.js';
import { buildDataframeDropTool } from './definitions/dataframe-drop.tool.js';
import { buildDataframeQueryTool } from './definitions/dataframe-query.tool.js';
import { buildGetPiPortfolioTool } from './definitions/get-pi-portfolio.tool.js';
import { buildGetProjectTool } from './definitions/get-project.tool.js';
import { buildGetPublicationLinksTool } from './definitions/get-publication-links.tool.js';
import { buildListReferenceTool } from './definitions/list-reference.tool.js';
import { buildSearchProjectsTool } from './definitions/search-projects.tool.js';

/** Builds every tool for one set of switches. A tool that is switched off stays listed as disabled. */
export function buildTools(gates: ToolGates) {
  return [
    buildSearchProjectsTool(gates),
    buildGetProjectTool(gates),
    buildGetPublicationLinksTool(gates),
    buildGetPiPortfolioTool(gates),
    buildAnalyzeFundingTool(gates),
    buildListReferenceTool(gates),
    buildDataframeDescribeTool(gates),
    buildDataframeQueryTool(gates),
    buildDataframeDropTool(gates),
  ];
}
