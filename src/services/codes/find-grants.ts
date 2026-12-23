/**
 * @fileoverview Finds the grants behind numbers given without an activity code, such as `CA240638`.
 * @module services/codes/find-grants
 */

import { parseProjectId } from '@/mcp-server/tools/project-id.js';
import { cleanText, includeFields } from '@/services/funding/award-row.js';
import type { CallBudget } from '@/services/reporter/call-budget.js';
import {
  getReporterService,
  MAX_PAGE_ROWS,
  PROJECT_WINDOW,
} from '@/services/reporter/reporter-service.js';

/**
 * Looks up every number in one search, which takes a request for each {@link MAX_PAGE_ROWS} award-years found. A
 * serial number stays with a grant that changes its activity code, but unrelated grants can share one too.
 *
 * @param numbers - Institute code and six-digit serial number, as `parseProjectId` gives for a `short` id.
 * @returns The core numbers on record under each number, oldest award first. Empty for one that has none.
 * @throws {McpError} What the service throws. A lookup cut short is a failure too, since what it didn't reach
 *   can't be told from what isn't there.
 */
export async function findGrants(
  numbers: readonly string[],
  call: CallBudget,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const grants = new Map<string, string[]>(numbers.map((number) => [number, []]));
  if (grants.size === 0) return grants;

  const { complete, rows, stoppedBy } = await getReporterService().readAllProjects(
    {
      criteria: { project_nums: [...grants.keys()], exclude_subprojects: true },
      fields: includeFields(['core_project_num']),
      maxPages: PROJECT_WINDOW / MAX_PAGE_ROWS,
    },
    call,
  );
  if (!complete) {
    throw stoppedBy ?? new Error('These grant numbers have more award-years than can be paged.');
  }

  for (const core of new Set(rows.map((row) => cleanText(row.core_project_num)))) {
    const id = core === null ? null : parseProjectId(core);
    if (id?.kind === 'grant') grants.get(`${id.icCode}${id.serial}`)?.push(id.core);
  }
  return grants;
}
