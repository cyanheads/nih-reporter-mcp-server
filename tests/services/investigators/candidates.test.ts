/**
 * @fileoverview Telling people apart on award-years, given rows no single search would return: in any order,
 * half filled in, and with several people of one name on one award.
 * @module tests/services/investigators/candidates.test
 */

import { describe, expect, it } from 'vitest';
import { parseInvestigatorName } from '@/mcp-server/tools/investigator-name.js';
import { describeInvestigator, tallyCandidates } from '@/services/investigators/candidates.js';
import { searchName } from '@/services/investigators/portfolio.js';
import type { UpstreamProject } from '@/services/reporter/types.js';
import { organization, person } from '../../fixtures/lookup-rows.js';
import { projectRows, type SourcePerson } from '../../fixtures/source-rows.js';
import { upstreamRow } from '../../helpers/award-rows.js';
import { openCall } from '../../helpers/calls.js';
import { settle, useFakeClock } from '../../helpers/fake-clock.js';
import { useFakeNih } from '../../helpers/fake-nih.js';

let nextApplId = 12_000_001;

/** One award-year that names `people`, neither active nor inactive unless told. */
const naming = (
  fiscal_year: number,
  people: SourcePerson[] | null,
  overrides: Partial<UpstreamProject> = {},
): UpstreamProject =>
  upstreamRow({
    appl_id: nextApplId++,
    fiscal_year,
    is_active: null,
    organization: null,
    principal_investigators: people,
    ...overrides,
  });

const tally = (rows: readonly UpstreamProject[], name: string) =>
  tallyCandidates(rows, parseInvestigatorName(name));

const wren = person('Wren', 'Tolliver', 701);
const beside = (someone: SourcePerson): SourcePerson => ({ ...someone, is_contact_pi: false });

describe('candidates', () => {
  it('are none among no rows, and among rows that name nobody', () => {
    const none = { candidates: [], unidentifiedRows: 0 };
    expect(tally([], 'Tolliver')).toEqual(none);
    expect(tally([naming(2020, null), naming(2021, [])], 'Tolliver')).toEqual(none);
  });

  it('come exact first, then latest funded, then most often, then by id, in whatever order the rows came', () => {
    const as = (profileId: number, first = 'Wren') => [person(first, 'Tolliver', profileId)];
    const rows = [
      naming(2026, as(705, 'Wrenna')),
      naming(2025, as(705, 'Wrenna')),
      naming(2024, as(704)),
      naming(2019, as(701)),
      naming(2024, as(702)),
      naming(2011, as(704)),
      naming(2018, as(701)),
      naming(2012, as(703)),
      naming(2017, as(701)),
      naming(2024, as(703)),
    ];
    const expected = [
      [703, 'exact', 2024, 2],
      [704, 'exact', 2024, 2],
      [702, 'exact', 2024, 1],
      [701, 'exact', 2019, 3],
      [705, 'partial', 2026, 2],
    ];
    for (const order of [rows, rows.toReversed()]) {
      expect(
        tally(order, 'Tolliver, Wren').candidates.map((item) => [
          item.profile_id,
          item.name_match,
          item.last_fiscal_year,
          item.award_years,
        ]),
      ).toEqual(expected);
    }
  });

  it('are exact when any one of their awards writes the name as typed', () => {
    // NIH writes this middle name out on one award and shortens it on the other.
    const rows = [
      naming(2024, [person('Wren', 'Tolliver', 701, { middle: 'Ada' })]),
      naming(2010, [person('Wren', 'Tolliver', 701, { middle: 'A.' })]),
    ];
    for (const order of [rows, rows.toReversed()]) {
      expect(tally(order, 'Tolliver, Wren A').candidates).toMatchObject([
        { name: 'Wren Ada Tolliver', name_match: 'exact', award_years: 2 },
      ]);
    }
    expect(tally(rows.slice(0, 1), 'Tolliver, Wren A').candidates).toMatchObject([
      { name_match: 'partial' },
    ]);
  });

  it('fit initials on the awards that have the middle name and on those that leave it out', () => {
    const rows = [
      naming(2024, [person('Wren', 'Tolliver', 701, { middle: 'Ada' })]),
      naming(2010, [person('WREN', 'TOLLIVER', 701)]),
      naming(2022, [person('Willa', 'Tolliver', 702)]),
      naming(2023, [person('Wren', 'Tolliver', 703, { middle: 'Beth' })]),
      naming(2025, [person('Wren', 'Tolliverson', 704, { middle: 'Ada' })]),
    ];
    for (const typed of ['Tolliver WA', 'Tolliver, W. A.']) {
      expect(
        tally(rows, typed).candidates.map((item) => [
          item.profile_id,
          item.name_match,
          item.award_years,
        ]),
      ).toEqual([
        [701, 'partial', 2],
        [702, 'partial', 1],
      ]);
    }
  });

  it('are exact when any one of their awards has the suffix that was typed', () => {
    const rows = [
      naming(2024, [person('Wren', 'Tolliver', 701)]),
      naming(2010, [person('WREN', 'TOLLIVER, JR', 701)]),
      naming(2025, [person('Wren', 'Tolliver', 702)]),
    ];
    expect(
      tally(rows, 'Tolliver, Wren, Jr.').candidates.map((item) => [
        item.profile_id,
        item.name_match,
      ]),
    ).toEqual([
      [701, 'exact'],
      [702, 'partial'],
    ]);
  });

  it('cover only the awards on which their name fits', () => {
    // One account under a former name, which the typed one does not fit.
    const rows = [
      naming(2024, [person('Wren', 'Tolliver', 701)]),
      naming(2009, [person('Wren', 'Quarrowby', 701)]),
    ];
    expect(tally(rows, 'Tolliver').candidates).toMatchObject([
      { first_fiscal_year: 2024, last_fiscal_year: 2024, award_years: 1 },
    ]);
  });

  it('can be two people on one award, each with their own part in it', () => {
    const rows = [
      naming(2022, [wren, person('Bram', 'Tolliver', 702, { isContact: false })], {
        is_active: true,
        organization: organization('ALPHA COLLEGE', '1'),
      }),
    ];
    const shared = {
      name_match: 'exact',
      organizations: [{ name: 'ALPHA COLLEGE', first_fiscal_year: 2022, last_fiscal_year: 2022 }],
      first_fiscal_year: 2022,
      last_fiscal_year: 2022,
      award_years: 1,
      has_active_award: true,
    };
    expect(tally(rows, 'Tolliver').candidates).toEqual([
      { ...shared, profile_id: 701, name: 'Wren Tolliver', organizations_as_contact: true },
      { ...shared, profile_id: 702, name: 'Bram Tolliver', organizations_as_contact: false },
    ]);
  });

  it('count an award once when it lists the same person twice', () => {
    const rows = [naming(2022, [wren, beside(wren)])];
    expect(tally(rows, 'Tolliver').candidates).toMatchObject([
      { profile_id: 701, award_years: 1, organizations_as_contact: true },
    ]);
  });

  it.each([
    { said: [null, false, null], has: false },
    { said: [null, true, false], has: true },
  ])('have an active award only when one says so: $said', ({ has, said }) => {
    const rows = said.map((is_active, index) => naming(2020 + index, [wren], { is_active }));
    expect(tally(rows, 'Tolliver').candidates[0]?.has_active_award).toBe(has);
  });
});

describe('people without a profile id', () => {
  const unidentified = person('Wren', 'Tolliver', null);

  it('are counted by award, beside whoever on it can be identified', () => {
    const rows = [
      naming(1990, [unidentified, person('Wrenna', 'Tolliver', null)]),
      naming(1991, [wren, beside(unidentified)]),
      naming(1992, [person('Isolde', 'Quarrowby', null)]),
      naming(1993, [{ ...unidentified, profile_id: undefined as never }]),
    ];
    const { candidates, unidentifiedRows } = tally(rows, 'Tolliver');
    expect(unidentifiedRows).toBe(3);
    expect(candidates.map((item) => [item.profile_id, item.award_years])).toEqual([[701, 1]]);
  });
});

describe('a person', () => {
  const describeWren = (rows: readonly UpstreamProject[]) => describeInvestigator(701, rows);

  it('is nobody when no award names them', () => {
    expect(describeWren([])).toBeNull();
    expect(
      describeWren([naming(2020, null), naming(2021, [person('Wren', 'Tolliver', 702)])]),
    ).toBeNull();
  });

  it('goes by the name on the latest award that has one', () => {
    const rows = [
      naming(2015, [person('Wren', 'Quarrowby', 701)]),
      naming(2024, [person(null, ' ', 701)]),
      naming(2020, [person('Wren', 'Tolliver', 701, { middle: 'Ada' })]),
    ];
    expect(describeWren(rows)?.name).toBe('Wren Ada Tolliver');
    expect(describeWren(rows.slice(1, 2))?.name).toBeNull();
  });

  it('returns to an organization without having two of it', () => {
    const at = (year: number, name: string, code: string) =>
      naming(year, [wren], { organization: organization(name, code) });
    const rows = [
      at(2012, 'BETA INSTITUTE', '2'),
      at(2020, 'ALPHA UNIVERSITY', '1'),
      at(2009, 'ALPHA COLLEGE', '1'),
      at(2015, 'BETA INSTITUTE', '2'),
    ];
    for (const order of [rows, rows.toReversed()]) {
      expect(describeWren(order)?.organizations).toEqual([
        { name: 'ALPHA UNIVERSITY', first_fiscal_year: 2009, last_fiscal_year: 2020 },
        { name: 'BETA INSTITUTE', first_fiscal_year: 2012, last_fiscal_year: 2015 },
      ]);
    }
  });

  it('is placed by what the awards say of their organizations, however little', () => {
    const rows = [
      naming(2024, [wren], { organization: null }),
      // The latest award of this one gives its id alone, so an earlier one has to name it.
      naming(2023, [wren], { organization: { org_ipf_code: '1', org_name: ' ' } }),
      naming(2020, [wren], { organization: { org_ipf_code: '1', org_name: 'ALPHA  COLLEGE' } }),
      naming(2018, [wren], { organization: { org_name: 'NO CODE LABORATORY' } }),
      naming(2016, [wren], { organization: { org_name: 'NO CODE LABORATORY' } }),
      naming(2014, [wren], { organization: { org_ipf_code: '9' } }),
    ];
    expect(describeWren(rows)).toMatchObject({
      organizations: [
        { name: 'ALPHA COLLEGE', first_fiscal_year: 2020, last_fiscal_year: 2023 },
        { name: 'NO CODE LABORATORY', first_fiscal_year: 2016, last_fiscal_year: 2018 },
      ],
      first_fiscal_year: 2014,
      last_fiscal_year: 2024,
      award_years: 6,
    });
  });

  it('is placed by their own awards alone once there is one', () => {
    const host = person('Isolde', 'Quarrowby', 702);
    const guest = naming(2024, [host, beside(wren)], {
      organization: organization('HOST UNIVERSITY', '5'),
    });
    const own = naming(2010, [wren], { organization: organization('ALPHA COLLEGE', '1') });
    expect(describeWren([guest])).toMatchObject({
      organizations: [{ name: 'HOST UNIVERSITY' }],
      organizations_as_contact: false,
    });
    expect(describeWren([guest, own])).toMatchObject({
      organizations: [{ name: 'ALPHA COLLEGE' }],
      organizations_as_contact: true,
      last_fiscal_year: 2024,
    });
  });
});

describe('searchName org_name', () => {
  useFakeClock();
  const nih = useFakeNih();

  it('sends an ASCII org_name as given', async () => {
    nih.projects(
      projectRows(1, () => ({
        fiscal_year: 2024,
        organization: organization('WESTERMOOR COLLEGE', '1'),
        principal_investigators: [wren],
      })),
    );
    const found = await settle(
      searchName(
        { name: 'Tolliver, Wren', orgName: 'WESTERMOOR', fiscalYears: [2024] },
        openCall(),
      ),
    );
    expect(found.only?.profile_id).toBe(701);
    expect(nih.requests[0]?.body.criteria.org_names).toEqual(['WESTERMOOR']);
  });

  it('sends both typed and accent-stripped forms for an accented org_name', async () => {
    nih.projects(
      projectRows(1, () => ({
        fiscal_year: 2024,
        organization: organization('UNIVERSITE DE MONTREAL', '1'),
        principal_investigators: [wren],
      })),
    );
    const found = await settle(
      searchName(
        { name: 'Tolliver, Wren', orgName: 'Université de Montréal', fiscalYears: [2024] },
        openCall(),
      ),
    );
    expect(found.only?.profile_id).toBe(701);
    expect(nih.requests[0]?.body.criteria.org_names).toEqual([
      'Université de Montréal',
      'Universite de Montreal',
    ]);
  });
});
