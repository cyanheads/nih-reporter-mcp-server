/**
 * @fileoverview Preloaded into a spawned server, where no test can reach in to replace `fetch`. It answers every
 * project search with two invented awards and refuses all else, so nothing the server does reaches a network.
 * @module tests/helpers/offline-fetch
 */

import { projectRow } from '../fixtures/source-rows.js';

const PROJECT_SEARCH = 'https://api.reporter.nih.gov/v2/projects/search';

const ROWS = [
  projectRow({ appl_id: 10_000_001, award_amount: 100_000 }),
  projectRow({ appl_id: 10_000_002, award_amount: 250_000, core_project_num: 'R01CA900002' }),
];

globalThis.fetch = Object.assign(
  async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== PROJECT_SEARCH) throw new Error(`This server is offline: ${url}`);
    return Response.json({ meta: { total: ROWS.length }, results: ROWS });
  },
  { preconnect() {} },
);
