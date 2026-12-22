/**
 * @fileoverview Award-years whose every text is an attack or an accident: markup, SQL, paths, control characters,
 * and blanks where NIH holds a value. Each other row is an ordinary one, so that searches still find something.
 * @module tests/fixtures/hostile-rows
 */

import { ADVERSARIAL_STRINGS } from '@cyanheads/mcp-ts-core/testing/fuzz';
import { HOSTILE_LINES, LINE_BREAKS } from '../helpers/markdown.js';
import { person } from './lookup-rows.js';
import {
  projectRow,
  publicationRow,
  type SourceProject,
  type SourcePublication,
} from './source-rows.js';

/** No field NIH sends is near the length of the longest attacks, which would only slow every render down. */
const HOSTILE_TEXTS = [
  ...ADVERSARIAL_STRINGS.filter(({ length }) => length < 1000),
  ...HOSTILE_LINES.map(({ raw }) => raw),
  ...LINE_BREAKS.map(({ char }) => `one${char}| two |${char}# three`),
];

const TEXT_FIELDS = [
  'abstract_text',
  'activity_code',
  'agency_code',
  'award_notice_date',
  'award_type',
  'budget_end',
  'budget_start',
  'cfda_code',
  'cong_dist',
  'core_project_num',
  'funding_mechanism',
  'opportunity_number',
  'phr_text',
  'pref_terms',
  'project_detail_url',
  'project_end_date',
  'project_num',
  'project_start_date',
  'project_title',
  'spending_categories_desc',
  'subproject_id',
] as const satisfies (keyof SourceProject)[];

/** The hostile texts from the `start`th on, one for each call. */
function textsFrom(start: number): () => string {
  let next = start;
  return () => HOSTILE_TEXTS[next++ % HOSTILE_TEXTS.length] ?? '';
}

function hostileRow(index: number): SourceProject {
  const text = textsFrom(index * 7);
  const row = projectRow({ appl_id: 13_000_000 + index, fiscal_year: 1985 + (index % 42) });
  return {
    ...row,
    ...Object.fromEntries(TEXT_FIELDS.map((field) => [field, text()])),
    agency_ic_admin: { abbreviation: text(), code: text(), name: text() },
    agency_ic_fundings: [
      {
        abbreviation: text(),
        code: text(),
        direct_cost_ic: null,
        fy: 2024,
        indirect_cost_ic: null,
        name: text(),
        total_cost: index % 3 === 0 ? null : index,
      },
    ],
    award_amount: index % 3 === 0 ? null : index * 1000.5,
    full_study_section: { group_code: null, name: text(), srg_code: text() },
    is_active: [true, false, null][index % 3] ?? null,
    organization: row.organization && {
      ...row.organization,
      dept_type: text(),
      org_city: text(),
      org_country: text(),
      org_ipf_code: text(),
      org_name: text(),
      org_state: text(),
    },
    principal_investigators: [
      person(text(), text(), index % 4 === 0 ? null : 900 + index),
      person('Wren', 'Tolliver', 501, { isContact: false }),
    ],
    program_officers: [person(text(), text(), null)],
  };
}

/** 120 award-years, every second one hostile, with consecutive ids. */
export const HOSTILE_ROWS: readonly SourceProject[] = Array.from({ length: 120 }, (_, index) =>
  index % 2 === 0
    ? hostileRow(index)
    : projectRow({
        appl_id: 13_000_000 + index,
        fiscal_year: 1985 + (index % 42),
        principal_investigators: [person('Wren', 'Tolliver', 501)],
      }),
);

/** A link to each of those awards, under a grant number that is as hostile as the award. */
export const HOSTILE_LINKS: readonly SourcePublication[] = HOSTILE_ROWS.map((row, index) =>
  publicationRow({
    applid: row.appl_id,
    coreproject: row.core_project_num ?? '',
    pmid: 38_100_000 + (index % 30),
  }),
);
