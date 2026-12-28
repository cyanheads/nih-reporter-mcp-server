/**
 * @fileoverview What a caller is told about a canvas before writing SQL: the four tables meant for them, columns
 * that match what the engine holds, and the cohorts behind the rows.
 * @module tests/mcp-server/tools/definitions/dataframe-describe.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { fundingStore, startCanvas, stopClock, useCanvas } from '../../../helpers/canvas.js';
import { describeCanvas, rowsOf } from '../../../helpers/funding-tools.js';
import {
  addPartialCohort,
  PARTIAL,
  stageSmallCanvas,
  WHOLE,
} from '../../../helpers/staged-canvas.js';

useCanvas();

/** The columns the design promises, as `name TYPE`. */
const COLUMNS = {
  award_years: [
    'appl_id INTEGER',
    'project_key VARCHAR',
    'core_project_num VARCHAR',
    'project_num VARCHAR',
    'subproject_id VARCHAR',
    'title VARCHAR',
    'fiscal_year INTEGER',
    'agency_code VARCHAR',
    'administering_ic VARCHAR',
    'administering_ic_code VARCHAR',
    'activity_code VARCHAR',
    'award_type VARCHAR',
    'funding_mechanism VARCHAR',
    'opportunity_number VARCHAR',
    'study_section VARCHAR',
    'study_section_name VARCHAR',
    'org_name VARCHAR',
    'org_ipf_code VARCHAR',
    'org_type_code VARCHAR',
    'org_type_name VARCHAR',
    'org_department VARCHAR',
    'org_city VARCHAR',
    'org_state VARCHAR',
    'org_country VARCHAR',
    'congressional_district VARCHAR',
    'award_amount DOUBLE',
    'direct_cost DOUBLE',
    'indirect_cost DOUBLE',
    'is_multiyear BOOLEAN',
    'is_active BOOLEAN',
    'project_start DATE',
    'project_end DATE',
    'budget_start DATE',
    'budget_end DATE',
    'award_notice_date DATE',
    'date_added DATE',
  ],
  award_year_ics: [
    'appl_id INTEGER',
    'funding_ic VARCHAR',
    'funding_ic_code VARCHAR',
    'amount DOUBLE',
  ],
  cohorts: [
    'cohort_id VARCHAR',
    'filters VARCHAR',
    'matched_rows INTEGER',
    'read_rows INTEGER',
    'complete BOOLEAN',
  ],
  cohort_members: ['cohort_id VARCHAR', 'appl_id INTEGER'],
};

describe('a canvas with rows on it', () => {
  it('has four tables to query, with the columns the engine has', async () => {
    const canvas_id = await stageSmallCanvas();
    const { tables, text } = await describeCanvas(canvas_id);
    expect(tables.map(({ name, row_count }) => [name, row_count])).toEqual([
      ['award_years', 6],
      // One award has two funders and one has none on record.
      ['award_year_ics', 6],
      ['cohorts', 1],
      ['cohort_members', 7],
    ]);
    expect(
      Object.fromEntries(
        tables.map(({ columns, name }) => [name, columns.map((c) => `${c.name} ${c.type}`)]),
      ),
    ).toEqual(COLUMNS);
    for (const [name, columns] of Object.entries(COLUMNS)) {
      const held = await rowsOf(canvas_id, `DESCRIBE ${name}`);
      expect(held.map((row) => `${row.column_name} ${row.column_type}`)).toEqual(columns);
    }
    // The tables behind the views hold what must not be summed.
    expect(text).not.toContain('_all');
  });

  it('is described in words, table by table and column by column', async () => {
    const { tables, text } = await describeCanvas(await stageSmallCanvas());
    for (const { columns, description, name } of tables) {
      expect(text).toContain(`### \`${name}\``);
      expect(description).not.toBe('');
      expect(text).toContain(description);
      for (const column of columns) {
        expect(column.description, column.name).toMatch(/\w+ \w+/);
        expect(text).toContain(`| \`${column.name}\` | ${column.type} | ${column.description} |`);
      }
    }
  });

  it('says what a null means in a multi-year flag and in an organization type', async () => {
    const { tables } = await describeCanvas(await stageSmallCanvas());
    const about = Object.fromEntries(
      tables.flatMap(({ columns }) => columns.map(({ description, name }) => [name, description])),
    );
    expect(about.is_multiyear).toMatch(/False is RePORTER's N.*Null.*before FY2010/);
    expect(about.org_type_code).toMatch(/Null.*NIH.*outside the US.*university contracts/);
    expect(about.org_type_name).toMatch(/null/i);
    expect(about.budget_start).toMatch(/null/);
    expect(about.award_amount).toMatch(/multi-year award.*budget period/);
  });

  it('says how many subprojects it leaves out, and which cohorts it holds', async () => {
    const canvas_id = await stageSmallCanvas();
    await addPartialCohort(canvas_id);
    const answer = await describeCanvas(canvas_id);
    expect(answer).toMatchObject({
      canvas_id,
      cohorts: [
        {
          cohort_id: WHOLE,
          complete: true,
          filters: [{ filter: 'fiscal_years', values: ['2022', '2023', '2024'] }],
          matched_rows: 7,
          read_rows: 7,
        },
        { cohort_id: PARTIAL, complete: false, filters: [], matched_rows: 3, read_rows: 1 },
      ],
      uncounted_subprojects: 1,
    });
    expect(answer.text).toContain(`\`${canvas_id}\``);
    expect(answer.text).toContain('Subprojects left out of award_years:** 1');
    expect(answer.text).toContain('fiscal_years: 2022; 2023; 2024');
    expect(answer.text).toMatch(new RegExp(`${PARTIAL}.*1 of 3 matched.*no`));
  });

  it('gets another day from being described', async () => {
    stopClock(Date.UTC(2026, 11, 21, 15));
    startCanvas();
    const { expires_at, text } = await describeCanvas(await stageSmallCanvas());
    expect(expires_at).toBe('2026-12-22T15:00:00.000Z');
    expect(text).toContain(expires_at);
  });
});

it('an empty canvas has no table and no cohort', async () => {
  const canvas = await fundingStore().create(createMockContext());
  const answer = await describeCanvas(canvas.canvasId);
  expect(answer).toMatchObject({ cohorts: [], tables: [], uncounted_subprojects: 0 });
  expect(answer.text).toContain('Tables:** none');
});
