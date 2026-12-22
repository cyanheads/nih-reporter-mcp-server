/**
 * @fileoverview Rows as the funding and rendering code receives them: built in the source's shape, read by the
 * real response schema, and mapped by the real mapping.
 * @module tests/helpers/award-rows
 */

import { type AwardRow, toAwardRow } from '@/services/funding/award-row.js';
import { UpstreamProjectSchema } from '@/services/reporter/reporter-schemas.js';
import type { UpstreamProject } from '@/services/reporter/types.js';
import { projectRow } from '../fixtures/source-rows.js';

/** A row as `ReporterService` hands it on. Unlike the builder's, its nested values can be null. */
export function upstreamRow(overrides: Partial<UpstreamProject> = {}): UpstreamProject {
  return UpstreamProjectSchema.parse({ ...projectRow(), ...overrides });
}

/** An award-year ready to total. It has no funder detail unless given, since the builder's covers one amount only. */
export function award(overrides: Partial<UpstreamProject> = {}): AwardRow {
  return toAwardRow(upstreamRow({ agency_ic_fundings: null, ...overrides }));
}

/** {@link award} for each of `rows`. */
export function awards(...rows: Partial<UpstreamProject>[]): AwardRow[] {
  return rows.map((row) => award(row));
}

/**
 * What the source answers when `include_fields` is `fields`: those fields and nothing else, beside the row's
 * identity, which the service always asks for.
 */
export function asRequested(row: UpstreamProject, fields: readonly string[]): UpstreamProject {
  const asked = new Set(['ApplId', 'FiscalYear', ...fields].map((name) => name.toLowerCase()));
  return UpstreamProjectSchema.parse(
    Object.fromEntries(Object.entries(row).filter(([name]) => asked.has(name.replaceAll('_', '')))),
  );
}
