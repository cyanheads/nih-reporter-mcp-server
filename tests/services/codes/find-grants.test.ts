/**
 * @fileoverview Which grants stand behind numbers given without an activity code: how NIH is asked, and what an
 * answer, a missing part of one, or a failure is taken to mean.
 * @module tests/services/codes/find-grants.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { findGrants } from '@/services/codes/find-grants.js';
import { projectRows, type SourceProject } from '../../fixtures/source-rows.js';
import { openCall, openCallWithTimeLeft } from '../../helpers/calls.js';
import { rejectionOf, settle, useFakeClock } from '../../helpers/fake-clock.js';
import { pageOf, useFakeNih } from '../../helpers/fake-nih.js';
import { serve } from '../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

const find = async (numbers: readonly string[], call = openCall()) =>
  Object.fromEntries(await settle(findGrants(numbers, call)));

/** `years` award-years of each grant, in the order given. */
function awardYears(cores: readonly string[], years: number): SourceProject[] {
  return projectRows(cores.length * years, (index) => {
    const core = cores[Math.floor(index / years)] ?? null;
    return { core_project_num: core, project_num: `5${core}-01` };
  });
}

describe('findGrants', () => {
  it('asks for all numbers at once and tells one grant, several, and none apart', async () => {
    serve(nih, {
      projects: awardYears(['K99CA900001', 'R01HL900002', 'R00CA900001', 'R01CA900003'], 3),
    });
    expect(await find(['CA900001', 'HL900002', 'CA900009', 'CA900003'])).toEqual({
      CA900001: ['K99CA900001', 'R00CA900001'],
      HL900002: ['R01HL900002'],
      CA900009: [],
      CA900003: ['R01CA900003'],
    });
    expect(nih.requests.map(({ body }) => body)).toEqual([
      {
        criteria: {
          project_nums: ['CA900001', 'HL900002', 'CA900009', 'CA900003'],
          exclude_subprojects: true,
        },
        include_fields: ['ApplId', 'FiscalYear', 'CoreProjectNum'],
        limit: 500,
        offset: 0,
        sort_field: 'appl_id',
        sort_order: 'asc',
      },
    ]);
  });

  it('sends nothing when there is no number to look up', async () => {
    expect(await find([])).toEqual({});
    expect(nih.requests).toEqual([]);
  });

  it('asks once for a number given twice', async () => {
    serve(nih, { projects: awardYears(['R01CA900001'], 1) });
    expect(await find(['CA900001', 'CA900001'])).toEqual({ CA900001: ['R01CA900001'] });
    expect(nih.requests[0]?.body.criteria.project_nums).toEqual(['CA900001']);
  });

  it('counts an older contract that is numbered like a grant, and not the shared part of others', async () => {
    serve(nih, { projects: awardYears(['N01HC900159', 'N01HC90016-', 'R01HC900160'], 2) });
    expect(await find(['HC900159', 'HC900160'])).toEqual({
      HC900159: ['N01HC900159'],
      HC900160: ['R01HC900160'],
    });
  });

  // A large grant has about a hundred award-years, and 50 numbers is the most a call takes.
  it('reads every page for 50 numbers of 108 award-years each, inside one call', async () => {
    const numbers = Array.from(
      { length: 50 },
      (_, index) => `CA9001${String(index).padStart(2, '0')}`,
    );
    const cores = numbers.map((number) => `R01${number}`);
    // The last number has a second grant, whose only award-year is the last row of the last page.
    serve(nih, {
      projects: [...awardYears(cores, 108), ...awardYears(['R37CA900149'], 1)].map(
        (row, index) => ({ ...row, appl_id: 10_000_001 + index }),
      ),
    });
    const found = await find(numbers);
    expect(nih.requests.map(({ body }) => body.offset)).toEqual([
      0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000,
    ]);
    expect(Object.keys(found)).toEqual(numbers);
    expect(Object.values(found).slice(0, -1)).toEqual(cores.slice(0, -1).map((core) => [core]));
    expect(found.CA900149).toEqual(['R01CA900149', 'R37CA900149']);
  });
});

describe('a lookup that is cut short', () => {
  const rows = awardYears(['R01CA900001', 'R01CA900002'], 400);

  it.each([
    { name: 'on its first page', failing: 0 },
    { name: 'on a later page', failing: 500 },
  ])(
    'fails with the upstream error $name, and says of no number that it has no grant',
    async ({ failing }) => {
      nih.projects((request) =>
        request.body.offset === failing ? { status: 500 } : pageOf(rows, request),
      );
      const error = await settle(rejectionOf(findGrants(['CA900001', 'CA900002'], openCall())));
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.ServiceUnavailable,
        data: { reason: 'upstream_unavailable' },
      });
    },
  );

  it('fails when the time runs out between pages, and picks up from there when it is repeated', async () => {
    nih.projects((request) => ({ ...pageOf(rows, request), delayMs: 2500 }));
    const call = await openCallWithTimeLeft(5000);
    const error = await settle(rejectionOf(findGrants(['CA900001', 'CA900002'], call)));
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'deadline_exceeded' },
    });
    const sentBefore = nih.requests.length;
    expect(await find(['CA900001', 'CA900002'])).toEqual({
      CA900001: ['R01CA900001'],
      CA900002: ['R01CA900002'],
    });
    expect(nih.requests.slice(sentBefore).map(({ body }) => body.offset)).toEqual([500]);
  });

  it("ends in the caller's own cancellation, and not in an answer", async () => {
    const caller = new AbortController();
    nih.projects((request) => {
      if (request.body.offset === 500) caller.abort();
      return pageOf(rows, request);
    });
    const error = await settle(rejectionOf(findGrants(['CA900001'], openCall(caller.signal))));
    expect(error.code).toBe(JsonRpcErrorCode.RequestCancelled);
  });
});
