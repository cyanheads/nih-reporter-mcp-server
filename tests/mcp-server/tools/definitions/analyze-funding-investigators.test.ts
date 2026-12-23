/**
 * @fileoverview The funding of a group of investigators: an award that names several of them counts once, the
 * subprojects that name them are counted beside the totals, and whatever goes wrong with that count leaves the
 * totals as they are.
 * @module tests/mcp-server/tools/definitions/analyze-funding-investigators.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { centerRow, fundedRow, paidBy, subprojectRow } from '../../../fixtures/funded-rows.js';
import { organization, person } from '../../../fixtures/lookup-rows.js';
import type { SourceProject } from '../../../fixtures/source-rows.js';
import { CLOCK_START, settle, useFakeClock } from '../../../helpers/fake-clock.js';
import { type NihReply, pageOf, useFakeNih } from '../../../helpers/fake-nih.js';
import {
  type Analysis,
  analyze,
  buildFundingTools,
  failureOf,
} from '../../../helpers/funding-tools.js';
import { getPortfolio } from '../../../helpers/lookup-tools.js';
import { serve } from '../../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();
// The engine behind a canvas does real work, which a fake clock would run past.
const tools = buildFundingTools({ canvasEnabled: false });

const WREN = 701;
const ISOLDE = 702;
/** Named on a subproject alone. */
const BRAM = 703;
const NOBODY = 799;

const wren = person('Wren', 'Tolliver', WREN);
const isolde = person('Isolde', 'Quarrowby', ISOLDE);
const by = (...principal_investigators: SourceProject['principal_investigators'] & object) => ({
  principal_investigators,
});

/** Three awards, one of them with two of the people, and a center whose subprojects name two that it doesn't. */
const AWARDS: SourceProject[] = [
  fundedRow(1001, 100, { ...by(wren), fiscal_year: 2023 }),
  fundedRow(1002, 250, {
    ...by(wren, { ...isolde, is_contact_pi: false }),
    agency_ic_fundings: [paidBy('NCI', 150), paidBy('NIA', 100)],
  }),
  fundedRow(1003, 400, by(isolde)),
  centerRow(2001, 1000, { ...by(person('Dorrit', 'Rectorly', 704)), project_title: 'A center' }),
  subprojectRow(2002, 300, { ...by(wren), project_title: 'Tidal memory' }),
  subprojectRow(2003, 200, {
    ...by(person('Bram', 'Fennimuir', BRAM)),
    project_title: 'Tidal ice',
  }),
];

type Input = Parameters<typeof analyze>[0];

const total = (input: Input): Promise<Analysis> => settle(analyze(input, { tools }));
const totalAll = (input: Input) => {
  serve(nih, { projects: AWARDS });
  return total(input);
};

const LEFT_OUT = (count: string, who = 'these investigators') =>
  `Subprojects that name ${who} are not counted (${count}), as in nihreporter_get_pi_portfolio. To list them, call nihreporter_search_projects with the same filters and include_subprojects true.`;
const UNKNOWN_COUNT = (who = 'these investigators') =>
  `Subprojects that name ${who} are not counted, and RePORTER didn't say how many there are.`;
const NOT_NAMED = (id: number) =>
  `No award in this set names profile id ${id}. RePORTER may name the person only on subprojects or outside any other filter, or may not hold the id.`;

const countRequests = () =>
  nih.requests.filter(({ body }) => body.criteria.sub_project_only !== undefined);

describe('totals', () => {
  it('of one person are those of the portfolio', async () => {
    const figures = { award_years: 2, projects: 2, total_award_amount: 350 };
    const { subproject_award_years, totals } = await (async () => {
      serve(nih, { projects: AWARDS });
      return getPortfolio({ pi_profile_id: WREN });
    })();
    expect({ subproject_award_years, totals }).toMatchObject({
      subproject_award_years: 1,
      totals: { ...figures, median_award_amount: 175 },
    });
    const analysis = await total({ pi_profile_ids: [WREN] });
    expect(analysis.totals).toMatchObject({ ...figures, median_award_amount: 175 });
    expect(analysis.notice).toBe(LEFT_OUT('1 award-year', 'this investigator'));
  });

  it('count an award once that names two of the people', async () => {
    const { breakdowns, cohort, totals, unmatched_values } = await totalAll({
      group_by: ['fiscal_year', 'administering_ic', 'funding_ic'],
      pi_profile_ids: [WREN, ISOLDE],
    });
    expect(totals).toMatchObject({ award_years: 3, projects: 3, total_award_amount: 750 });
    expect(
      breakdowns.map(({ groups }) =>
        groups.map((g) => [g.key, g.award_years, g.total_award_amount]),
      ),
    ).toEqual([
      [
        ['2023', 1, 100],
        ['2024', 2, 650],
      ],
      [['NCI', 3, 750]],
      [
        ['NCI', 3, 650],
        ['NIA', 1, 100],
      ],
    ]);
    expect(cohort.filters).toEqual([
      { filter: 'pi_profile_ids', values: ['701', '702'] },
      { filter: 'include_subprojects', values: ['false'] },
    ]);
    expect(unmatched_values).toEqual([]);
  });

  it('take in subprojects that a phrase finds without their parent, and say how that differs', async () => {
    const answer = await totalAll({ pi_profile_ids: [WREN, BRAM], text: 'Tidal' });
    expect(answer.totals).toMatchObject({
      award_years: 2,
      subprojects_counted: 2,
      total_award_amount: 500,
    });
    expect(answer.notice).toBe(
      "2 subprojects matched where their parent award didn't, and are counted in place of their parents. NIH's amounts for a center's subprojects can add up to more than the center's own award. nihreporter_get_pi_portfolio leaves subprojects out, so its totals can be lower.",
    );
  });

  it('carry no name and no id of an investigator', async () => {
    // The ids asked for are in the filters, and nowhere else.
    const { award_years, breakdowns, text } = await totalAll({ pi_profile_ids: [WREN, ISOLDE] });
    expect(award_years).toHaveLength(3);
    expect(JSON.stringify({ award_years, breakdowns })).not.toMatch(/principal|\b70[12]\b/);
    expect(text).not.toMatch(/Tolliver|Quarrowby/);
  });
});

describe('what is asked of NIH', () => {
  it('is the awards with their investigators, and then one count of the subprojects', async () => {
    await totalAll({ agencies: ['NCI'], pi_profile_ids: [WREN, ISOLDE] });
    expect(nih.requests.map(({ body }) => [body.criteria, body.limit])).toEqual([
      [{ agencies: ['NCI'], exclude_subprojects: true, pi_profile_ids: [WREN, ISOLDE] }, 500],
      [{ agencies: ['NCI'], pi_profile_ids: [WREN, ISOLDE], sub_project_only: true }, 1],
    ]);
    expect(nih.requests[0]?.body.include_fields).toContain('PrincipalInvestigators');
    expect(nih.requests[1]?.body.include_fields).toEqual(['ApplId', 'FiscalYear']);
  });

  it.each<{ input: Input; name: string }>([
    { name: 'no investigator is asked for', input: { fiscal_years: [2024] } },
    { name: 'the list of them is blank', input: { fiscal_years: [2024], pi_profile_ids: [] } },
    { name: 'text is searched for', input: { pi_profile_ids: [WREN], text: 'Tidal' } },
  ])('has no such count when $name', async ({ input }) => {
    await totalAll(input);
    expect(nih.requests).toHaveLength(1);
    expect(countRequests()).toEqual([]);
  });

  it('has no such count when a spending category is named', async () => {
    nih.projects(AWARDS.slice(0, 2));
    await total({ pi_profile_ids: [WREN], spending_categories: ['132'] });
    expect(nih.requests).toHaveLength(1);
  });

  it('never has the investigators of awards that were asked for by something else', async () => {
    await totalAll({ fiscal_years: [2024] });
    expect(nih.requests[0]?.body.include_fields).not.toContain('PrincipalInvestigators');
  });
});

describe('the count of subprojects left out', () => {
  /** Serves the awards, and `reply` in answer to the count. */
  const countAnswers = (reply: NihReply) => {
    const parents = AWARDS.filter(({ subproject_id }) => subproject_id === null).slice(0, 3);
    nih.projects((request) =>
      request.body.criteria.sub_project_only ? reply : pageOf(parents, request),
    );
    return total({ pi_profile_ids: [WREN, ISOLDE] });
  };
  const counted = (count: number) => ({ body: { meta: { total: count }, results: [] } });

  it.each([
    { count: 1, says: '1 award-year' },
    { count: 65, says: '65 award-years' },
    { count: 1234, says: '1,234 award-years' },
  ])('is given: $count', async ({ count, says }) => {
    const { notice, text } = await countAnswers(counted(count));
    expect(notice).toBe(LEFT_OUT(says));
    expect(text).toContain(notice);
  });

  it('is not mentioned when there are none', async () => {
    expect((await countAnswers(counted(0))).notice).toBeUndefined();
  });

  it.each<{ name: string; reply: NihReply }>([
    { name: 'is refused', reply: { status: 403 } },
    { name: 'is one too many', reply: { status: 429, headers: { 'Retry-After': '30' } } },
    { name: 'meets an outage', reply: { status: 503 } },
    { name: 'is rejected', reply: { status: 400, body: { message: 'Not a valid request.' } } },
    { name: 'comes back unreadable', reply: { body: { rows: 3 } } },
    { name: 'loses its connection', reply: { networkError: new TypeError('fetch failed') } },
    { name: 'is never answered', reply: { delayMs: Number.POSITIVE_INFINITY } },
  ])('is said to be unknown when it $name, and the totals stand', async ({ reply }) => {
    const answer = await countAnswers(reply);
    expect(answer.totals).toMatchObject({ award_years: 3, total_award_amount: 750 });
    expect(answer.notice).toBe(UNKNOWN_COUNT());
    expect(answer.text).toContain(answer.notice);
  });

  it('holds the totals back for eight seconds at most', async () => {
    await countAnswers({ delayMs: Number.POSITIVE_INFINITY });
    expect(Date.now() - CLOCK_START).toBe(8000);
    expect(countRequests()).toMatchObject([{ aborted: true }]);
  });

  it('is not asked for when the call has no time left for it', async () => {
    nih.projects((request) => ({ ...pageOf(AWARDS.slice(0, 3), request), delayMs: 14_500 }));
    // Two slow checks and a slow page leave less than two of the 45 seconds.
    const { notice, totals } = await total({
      pi_profile_ids: [WREN, ISOLDE],
      study_sections: ['QQQQ', 'QQQR'],
    });
    expect(totals?.award_years).toBe(3);
    expect(notice).toBe(UNKNOWN_COUNT());
    expect(nih.requests).toHaveLength(3);
  });

  it('ends with the call when the caller cancels it', async () => {
    const caller = new AbortController();
    nih.projects((request) => {
      if (!request.body.criteria.sub_project_only) return pageOf(AWARDS.slice(0, 3), request);
      setTimeout(() => caller.abort(), 500);
      return { delayMs: Number.POSITIVE_INFINITY };
    });
    const result = await settle(
      runToolContract(tools.analyze, { pi_profile_ids: [WREN] } as never, {
        context: { signal: caller.signal },
      }),
    );
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled },
    });
    expect(result.structuredContent).not.toHaveProperty('totals');
  });
});

describe('profile ids that no award names', () => {
  it('are named beside the totals of the others', async () => {
    const answer = await totalAll({ pi_profile_ids: [ISOLDE, NOBODY] });
    expect(answer.totals).toMatchObject({ award_years: 2, total_award_amount: 650 });
    expect(answer.unmatched_values).toEqual([{ filter: 'pi_profile_ids', value: '799' }]);
    expect(answer.text).toContain('pi_profile_ids: "799"');
    expect(answer.notice).toBe(NOT_NAMED(NOBODY));
  });

  it('are an empty set and not an error when there are no others', async () => {
    const answer = await totalAll({ pi_profile_ids: [NOBODY] });
    expect(answer.totals).toMatchObject({ award_years: 0, total_award_amount: null });
    expect(answer.unmatched_values).toEqual([{ filter: 'pi_profile_ids', value: '799' }]);
    expect(answer.notice).toBe(
      `No award-years matched. Drop the narrowest filter and call nihreporter_analyze_funding again. ${NOT_NAMED(NOBODY)}`,
    );
  });

  it('can belong to someone on subprojects alone, which are counted beside them', async () => {
    const answer = await totalAll({ pi_profile_ids: [ISOLDE, BRAM] });
    expect(answer.unmatched_values).toEqual([{ filter: 'pi_profile_ids', value: '703' }]);
    expect(answer.notice).toBe(`${NOT_NAMED(BRAM)} ${LEFT_OUT('1 award-year')}`);
  });

  it('are not put down to subprojects when those were read', async () => {
    const answer = await totalAll({ pi_profile_ids: [BRAM, NOBODY], text: 'Tidal' });
    expect(answer.unmatched_values).toEqual([{ filter: 'pi_profile_ids', value: '799' }]);
    expect(answer.notice).toMatch(
      /^No award in this set names profile id 799\. RePORTER may name the person only outside any other filter, or may not hold the id\. 1 subproject /,
    );
  });
});

describe('several notices at once', () => {
  it('read as one paragraph, each in its place', async () => {
    const WESTERMOOR = organization('WESTERMOOR UNIVERSITY', '1');
    serve(nih, {
      projects: [
        fundedRow(1001, 100, {
          ...by(wren),
          fiscal_year: 2027,
          multiyear_award_flag: 'Y',
          organization: WESTERMOOR,
        }),
        fundedRow(1002, null, {
          ...by(isolde),
          organization: organization('UNIVERSITY OF WESTERMOOR', '2'),
        }),
        subprojectRow(2002, 300, { ...by(wren), organization: WESTERMOOR }),
      ],
    });
    const { notice } = await total({
      org_names: ['Westermoor University', 'GULLHAVEN'],
      pi_profile_ids: [WREN, ISOLDE, NOBODY],
    });
    expect(notice).toBe(
      [
        'Nothing in this set matches "GULLHAVEN". Any other filter may have left its awards out. Otherwise check the spelling, and for an organization search one distinctive word of its name alone.',
        NOT_NAMED(NOBODY),
        '"Westermoor University" matches 2 organizations: UNIVERSITY OF WESTERMOOR (1 award-year) and WESTERMOOR UNIVERSITY (1). One of them has exactly that name. To keep only some of them, send their full names in org_names with org_match "exact".',
        "FY2027 is still being awarded, so it isn't comparable with earlier years.",
        '1 award-year carries no published amount and is not in the total.',
        "1 award-year, with $100 of the total, is a multi-year award: one amount pays for the whole budget period and is booked in one fiscal year. Each group's part is in multiyear_award_amount. Set it apart before comparing years.",
        LEFT_OUT('1 award-year'),
      ].join(' '),
    );
  });
});

describe('input', () => {
  it('names an investigator by id and never by name', async () => {
    const error = await settle(failureOf(tools.analyze, { pi_name: 'Tolliver' } as never));
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.message).toContain('pi_name');
    expect(nih.requests).toHaveLength(0);
  });

  it('says that amounts are whole awards', () => {
    expect(tools.analyze.input.shape.pi_profile_ids.description).toContain(
      'RePORTER publishes no share per person.',
    );
  });
});
