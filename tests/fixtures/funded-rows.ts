/**
 * @fileoverview Award-years whose dollars a test can add up by hand, in the source's own shape.
 * @module tests/fixtures/funded-rows
 */

import { projectRow, type SourceFunding, type SourceProject } from './source-rows.js';

const FUNDERS = {
  NCI: { code: 'CA', name: 'NATIONAL CANCER INSTITUTE' },
  NHLBI: { code: 'HL', name: 'NATIONAL HEART, LUNG, AND BLOOD INSTITUTE' },
  NIA: { code: 'AG', name: 'NATIONAL INSTITUTE ON AGING' },
} as const;

/** What one institute paid toward an award. */
export function paidBy(ic: keyof typeof FUNDERS, amount: number | null): SourceFunding {
  const { code, name } = FUNDERS[ic];
  return {
    abbreviation: ic,
    code,
    direct_cost_ic: null,
    fy: 2024,
    indirect_cost_ic: null,
    name,
    total_cost: amount,
  };
}

/** An R01 of `amount` dollars that NCI pays in full, a grant of its own unless told otherwise. */
export function fundedRow(
  applId: number,
  amount: number | null,
  overrides: Partial<SourceProject> = {},
): SourceProject {
  const serial = String(applId % 1_000_000).padStart(6, '0');
  return projectRow({
    agency_ic_fundings: [paidBy('NCI', amount)],
    appl_id: applId,
    award_amount: amount,
    core_project_num: `R01CA${serial}`,
    project_num: `5R01CA${serial}-02`,
    ...overrides,
  });
}

/** `count` rows of `amount` dollars each, with consecutive ids from `from`. */
export function fundedRows(
  from: number,
  count: number,
  amount: number,
  overrides: Partial<SourceProject> = {},
): SourceProject[] {
  return Array.from({ length: count }, (_, index) => fundedRow(from + index, amount, overrides));
}

const CENTER = {
  activity_code: 'P30',
  core_project_num: 'P30CA900500',
  funding_mechanism: 'Research Centers',
  project_num: '5P30CA900500-12',
} as const satisfies Partial<SourceProject>;

/** The parent award of one cancer center, whose amount covers its subprojects. */
export function centerRow(
  applId: number,
  amount: number | null,
  overrides: Partial<SourceProject> = {},
): SourceProject {
  return fundedRow(applId, amount, { ...CENTER, ...overrides });
}

/** A subproject of the center {@link centerRow} builds. It repeats the center's `project_num`. */
export function subprojectRow(
  applId: number,
  amount: number | null,
  overrides: Partial<SourceProject> = {},
): SourceProject {
  return fundedRow(applId, amount, {
    ...CENTER,
    subproject_id: String(applId % 10_000).padStart(4, '0'),
    ...overrides,
  });
}
