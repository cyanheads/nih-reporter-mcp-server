/**
 * @fileoverview Reads a whole set of grant–article links, a page at a time.
 * @module services/reporter/read-all-links
 */

import type { CallBudget } from './call-budget.js';
import {
  getReporterService,
  MAX_PAGE_ROWS,
  type PublicationLink,
  type PublicationSearchRequest,
} from './reporter-service.js';

/**
 * Reads every link that meets `criteria`, or only the first page when more than `maxLinks` do. Links are
 * ordered by article alone, so a tie at a page edge can repeat one and hide another: `complete` is true only
 * when as many distinct ones were read as the source counts.
 */
export async function readAllLinks(
  criteria: PublicationSearchRequest['criteria'],
  maxLinks: number,
  call: CallBudget,
): Promise<{ complete: boolean; links: PublicationLink[]; total: number }> {
  const byPair = new Map<string, PublicationLink>();
  for (let offset = 0; ; offset += MAX_PAGE_ROWS) {
    const { links, total } = await getReporterService().searchPublications(
      { criteria, limit: MAX_PAGE_ROWS, offset },
      call,
    );
    for (const link of links) byPair.set(`${link.core_project_num} ${link.pmid}`, link);
    if (total > maxLinks || offset + MAX_PAGE_ROWS >= total) {
      return { complete: byPair.size === total, links: [...byPair.values()], total };
    }
  }
}
