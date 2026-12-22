/**
 * @fileoverview The three dataframe tools under the framework's contract suite: an answer and every declared error,
 * while counts are clamped and while they are refused.
 * @module tests/mcp-server/tools/definitions/dataframe-contract.test
 */

import { CanvasInstance } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode, validationError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fundedRow } from '../../../fixtures/funded-rows.js';
import { award } from '../../../helpers/award-rows.js';
import { openCall } from '../../../helpers/calls.js';
import {
  fundingStore,
  holdDeadlines,
  holdWrite,
  passDeadlines,
  useCanvas,
} from '../../../helpers/canvas.js';
import { buildFundingTools, CLAMP_MODES } from '../../../helpers/funding-tools.js';
import { stageSmallCanvas } from '../../../helpers/staged-canvas.js';

useCanvas({ shared: true });

let staged: string;
beforeAll(async () => {
  staged = await stageSmallCanvas();
});

/** Input whose canvas is known only when a case runs. */
const onCanvas = <Rest extends object>(rest: Rest) => ({
  ...rest,
  get canvas_id() {
    return staged;
  },
});

const { NotFound, Timeout, ValidationError } = JsonRpcErrorCode;
const NO_CANVAS = {
  code: NotFound,
  name: 'canvas_not_found',
  reason: 'canvas_not_found',
};

const SQL_ERRORS = [
  { reason: 'missing_table', code: NotFound, sql: 'SELECT * FROM awards' },
  { reason: 'invalid_sql', code: ValidationError, sql: 'SELECT amount FROM award_years' },
  {
    reason: 'sql_execution_error',
    code: ValidationError,
    sql: 'SELECT CAST(project_num AS INTEGER) AS n FROM award_years',
  },
  { reason: 'non_select_statement', code: ValidationError, sql: 'DROP TABLE cohorts' },
  { reason: 'sql_read_only', code: ValidationError, sql: "SELECT * FROM 'data.csv'" },
  { reason: 'denied_function', code: ValidationError, sql: "SELECT * FROM read_csv('data.csv')" },
  {
    reason: 'plan_operator_not_allowed',
    code: ValidationError,
    sql: 'SELECT * FROM award_years a, range(a.fiscal_year)',
  },
  { reason: 'multi_statement', code: ValidationError, sql: 'SELECT 1 AS a; SELECT 2 AS b' },
  { reason: 'system_catalog_access', code: ValidationError, sql: 'SELECT * FROM sqlite_master' },
];

const SELECT = 'SELECT appl_id FROM award_years';

/** Does something in place of {@link SELECT}. What the store asks for itself goes through. */
function insteadOfSelect(
  act: (run: () => ReturnType<CanvasInstance['query']>) => never | Promise<never>,
) {
  const { query } = CanvasInstance.prototype;
  vi.spyOn(CanvasInstance.prototype, 'query').mockImplementation(function (
    this: CanvasInstance,
    ...args
  ) {
    const run = () => query.apply(this, args);
    return args[0] === SELECT ? act(run) : run();
  });
}

describe.each(CLAMP_MODES)('$mode', ({ clampLimits }) => {
  const tools = buildFundingTools({ clampLimits });

  toolContractSuite(tools.query, {
    success: [
      {
        name: 'returns rows',
        input: onCanvas({ sql: `${SELECT} ORDER BY appl_id`, row_limit: 2 }),
        expected: {
          columns: ['appl_id'],
          row_count: 2,
          rows: [{ appl_id: 1001 }, { appl_id: 1002 }],
          truncated: true,
        },
        assert: ({ content }) => {
          expect(content[0]).toMatchObject({ text: expect.stringContaining('| 1002 |') });
        },
      },
    ],
    errors: [
      { ...NO_CANVAS, input: { canvas_id: 'AAAAAAAAAA', sql: SELECT } },
      ...SQL_ERRORS.map(({ code, reason, sql }) => ({
        code,
        input: onCanvas({ sql }),
        name: reason,
        reason,
      })),
    ],
  });

  describe('when only the plan shows a file being read', () => {
    beforeEach(() => {
      insteadOfSelect(() => {
        throw validationError('The plan reads a file.', { reason: 'denied_function_in_plan' });
      });
    });
    toolContractSuite(tools.query, {
      success: [],
      errors: [
        {
          code: ValidationError,
          input: onCanvas({ sql: SELECT }),
          name: 'denied_function_in_plan',
          reason: 'denied_function_in_plan',
        },
      ],
    });
  });

  describe('when time runs out during a query', () => {
    beforeEach(() => {
      holdDeadlines();
      insteadOfSelect((run) => {
        const running = run();
        passDeadlines();
        return running as Promise<never>;
      });
    });
    toolContractSuite(tools.query, {
      success: [],
      errors: [
        {
          code: Timeout,
          input: onCanvas({ sql: SELECT }),
          name: 'query_timeout',
          reason: 'query_timeout',
        },
      ],
    });
  });

  toolContractSuite(tools.describe, {
    success: [
      {
        name: 'describes a canvas',
        input: onCanvas({}),
        expected: { uncounted_subprojects: 1 },
        assert: ({ content }) => {
          expect(content[0]).toMatchObject({ text: expect.stringContaining('### `award_years`') });
        },
      },
    ],
    errors: [{ ...NO_CANVAS, input: { canvas_id: 'AAAAAAAAAA' } }],
  });

  describe('when another call holds the canvas until time runs out', () => {
    beforeEach(async () => {
      const ctx = createMockContext();
      const store = fundingStore();
      const canvas = await store.create(ctx);
      holdDeadlines();
      const held = holdWrite('award_years_all');
      const writing = store.merge(
        canvas,
        { cohort_id: 'c'.repeat(12), filters: [], matched_rows: 1, resumedFrom: null },
        [award(fundedRow(1, 1))],
        openCall(),
      );
      await held.reached;
      const shared = staged;
      staged = canvas.canvasId;
      // Once the call is in line, which takes no timer.
      setImmediate(passDeadlines);
      return async () => {
        staged = shared;
        held.release();
        await writing;
      };
    });
    toolContractSuite(tools.describe, {
      success: [],
      errors: [
        { code: Timeout, input: onCanvas({}), name: 'query_timeout', reason: 'query_timeout' },
      ],
    });
  });

  toolContractSuite(tools.drop, {
    success: [
      {
        name: 'finds nothing to drop',
        input: { canvas_id: 'AAAAAAAAAA' },
        expected: { dropped: false },
      },
    ],
  });

  it('declares each reason it can end in', () => {
    const reasons = (tool: { errors?: readonly { reason: string }[] | undefined }) =>
      tool.errors?.map(({ reason }) => reason).toSorted();
    expect(reasons(tools.query)).toEqual(
      [
        'canvas_not_found',
        'denied_function_in_plan',
        'query_timeout',
        ...SQL_ERRORS.map(({ reason }) => reason),
      ].toSorted(),
    );
    expect(reasons(tools.describe)).toEqual(['canvas_busy', 'canvas_not_found', 'query_timeout']);
    expect(reasons(tools.drop)).toBeUndefined();
  });
});
