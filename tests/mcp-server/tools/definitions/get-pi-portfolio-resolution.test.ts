/**
 * @fileoverview From a name to one person: when a name resolves, when it has to be put back to the caller, and
 * what the candidates say about who they are.
 * @module tests/mcp-server/tools/definitions/get-pi-portfolio-resolution.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { grantYear, organization, person } from '../../../fixtures/lookup-rows.js';
import type { SourcePerson, SourceProject } from '../../../fixtures/source-rows.js';
import { useFakeClock } from '../../../helpers/fake-clock.js';
import { useFakeNih } from '../../../helpers/fake-nih.js';
import { failureOf, getPortfolio, TOOLS } from '../../../helpers/lookup-tools.js';
import { askedOf, serve } from '../../../helpers/nih-source.js';

useFakeClock();
const nih = useFakeNih();

const WESTERMOOR = organization('WESTERMOOR MARINE INSTITUTE', '9900077');

/** An award that names `people`, in a grant of its own. */
const naming = (
  applId: number,
  people: SourcePerson[] | null,
  overrides: Partial<SourceProject> = {},
) =>
  grantYear(applId, `R01CA${String(applId).slice(-6)}`, 2023, {
    principal_investigators: people,
    ...overrides,
  });

const wren = person('Wren', 'Tolliver', 501);

/** What an answer holds about a person when it is about nobody in particular. */
const NOBODY = {
  investigator: null,
  totals: null,
  projects: [],
  project_count: null,
  by_administering_ic: [],
  by_fiscal_year: [],
  co_investigators: [],
  subproject_award_years: null,
  publication_links: null,
};

const NOT_FOUND =
  'No investigator matched. Try the last name alone, or search by topic or organization with nihreporter_search_projects.';

describe('a name resolves', () => {
  it('when one person has exactly that name, whoever matches in part', async () => {
    serve(nih, {
      projects: [
        naming(10_900_001, [wren]),
        naming(10_900_002, [person('Wrenna', 'Tolliver', 502)]),
        naming(10_900_003, [person('Wren', 'Tolliverson', 503)], { fiscal_year: 2025 }),
      ],
    });
    const answer = await getPortfolio({ pi_name: 'Tolliver, Wren' });
    expect(answer).toMatchObject({
      status: 'resolved',
      resolved_from_name: true,
      candidates_complete: true,
      rows_matched: 3,
      rows_read: 3,
      candidate_count: 3,
      investigator: { profile_id: 501, name: 'Wren Tolliver' },
    });
    // The others stay visible, below the exact match although one is more recent.
    expect(answer.candidates.map((item) => [item.profile_id, item.name_match])).toEqual([
      [501, 'exact'],
      [503, 'partial'],
      [502, 'partial'],
    ]);
    expect(answer.guidance).toMatch(/only investigator named exactly "Tolliver, Wren"/);
    expect(answer.guidance).toContain('candidates also lists 2 whose name matches in part.');
  });

  it('and says how many of the others its cut list leaves out', async () => {
    serve(nih, {
      projects: [
        naming(10_900_001, [wren]),
        naming(10_900_002, [person('Wrenna', 'Tolliver', 502)]),
        naming(10_900_003, [person('Wren', 'Tolliverson', 503)], { fiscal_year: 2025 }),
      ],
    });
    for (const [candidate_limit, said] of [
      [1, '2 others match in part, and candidates lists 0 of them.'],
      [2, '2 others match in part, and candidates lists 1 of them.'],
    ] as const) {
      const answer = await getPortfolio({ pi_name: 'Tolliver, Wren', candidate_limit });
      expect(answer).toMatchObject({ status: 'resolved', candidate_count: 3, truncated: true });
      expect(answer.candidates).toHaveLength(candidate_limit);
      expect(answer.guidance).toContain(said);
      expect(answer.guidance).toContain(`candidate_offset ${candidate_limit}`);
      expect(answer.guidance).not.toContain('also lists');
    }
  });

  it('and points past the most candidates one call can list', async () => {
    serve(nih, {
      projects: [
        naming(10_900_001, [wren]),
        ...Array.from({ length: 119 }, (_, index) =>
          naming(10_900_100 + index, [person('Wrenna', 'Tolliver', 700 + index)]),
        ),
      ],
    });
    const answer = await getPortfolio({ pi_name: 'Tolliver, Wren', candidate_limit: 500 });
    expect(answer).toMatchObject({ status: 'resolved', candidate_count: 120, truncated: true });
    expect(answer.guidance).toContain('119 others match in part, and candidates lists 99 of them.');
    expect(answer.guidance).not.toContain('Raise candidate_limit');
    expect(answer.next_candidate_offset).toBe(100);
    expect(answer.guidance).toContain('candidate_offset 100');
    const last = await getPortfolio({
      pi_name: 'Tolliver, Wren',
      candidate_offset: 100,
      candidate_limit: 100,
    });
    expect(last).toMatchObject({
      status: 'resolved',
      investigator: { profile_id: 501 },
      next_candidate_offset: null,
      totals: { award_years: 1 },
      truncated: false,
    });
    expect(last.candidates).toHaveLength(20);
    expect(last.guidance).toContain('119 others match in part, and candidates lists 20 of them.');
    const past = await getPortfolio({ pi_name: 'Tolliver, Wren', candidate_offset: 121 });
    expect(past).toMatchObject({
      status: 'resolved',
      candidates: [],
      totals: { award_years: 1 },
      truncated: false,
    });
    expect(past.guidance).toContain('candidates lists 0 of them.');
    expect(past.guidance).toContain('120 candidates');
  });

  it('when nobody has it exactly and one person has it in part, with a warning', async () => {
    serve(nih, {
      projects: [naming(10_900_001, [person('Wren', 'Tolliver', 501, { middle: 'Ada' })])],
    });
    const answer = await getPortfolio({ pi_name: 'Tolliver, Wre' });
    expect(answer).toMatchObject({
      status: 'resolved',
      resolved_from_name: true,
      candidates: [{ profile_id: 501, name: 'Wren Ada Tolliver', name_match: 'partial' }],
    });
    expect(answer.guidance).toMatch(/No investigator is named exactly "Tolliver, Wre"/);
  });

  it.each([
    'Tolliver, Wren',
    'TOLLIVER,wren',
    ' tolliver ,  Wren ',
    'Wren Tolliver',
    'tolliver wren',
    'Wren  Tolliver',
    'Tolliver',
  ])('as an exact match when written "%s"', async (pi_name) => {
    serve(nih, { projects: [naming(10_900_001, [wren])] });
    const { candidates, guidance, status } = await getPortfolio({ pi_name });
    expect(status).toBe('resolved');
    expect(candidates[0]?.name_match).toBe('exact');
    expect(guidance).toBeNull();
  });

  it.each([
    { stored: person('Jose', 'Munarriz', 511), typed: 'Munárriz, José' },
    { stored: person('José', 'Munárriz', 511), typed: 'Munarriz, Jose' },
    { stored: person('José  Luis', 'de  la Munárriz', 511), typed: 'De La Munarriz, jose luis' },
    { stored: person('José  Luis', 'Munárriz', 511), typed: 'jose luis   munarriz' },
  ])('across accents and double spaces, as in $typed', async ({ stored, typed }) => {
    serve(nih, { projects: [naming(10_900_001, [stored])] });
    const { candidates, status } = await getPortfolio({ pi_name: typed });
    expect(status).toBe('resolved');
    expect(candidates[0]?.name_match).toBe('exact');
  });

  it.each([
    { typed: 'Wren Ada Tolliver', match: 'exact' },
    { typed: 'Tolliver Wren Ada', match: 'exact' },
    { typed: 'Wren Tolliver', match: 'exact' },
    { typed: 'Tolliver, Wren', match: 'exact' },
    { typed: 'Tolliver, Wren A', match: 'partial' },
    { typed: 'Ada Tolliver', match: 'partial' },
  ])('$match for "$typed" where the name on file has a middle name', async ({ match, typed }) => {
    serve(nih, {
      projects: [naming(10_900_001, [person('Wren', 'Tolliver', 501, { middle: 'Ada' })])],
    });
    expect((await getPortfolio({ pi_name: typed })).candidates).toEqual([
      expect.objectContaining({ profile_id: 501, name_match: match }),
    ]);
  });

  it('on the person who fits and never on a co-investigator who does not', async () => {
    const pilot = person('Isolde', 'Quarrowby', 521);
    serve(nih, {
      projects: [
        naming(10_900_001, [pilot, { ...wren, is_contact_pi: false }]),
        naming(10_900_002, [pilot]),
      ],
    });
    const answer = await getPortfolio({ pi_name: 'Tolliver' });
    expect(answer.candidates.map(({ profile_id }) => profile_id)).toEqual([501]);
    expect(answer.investigator).toMatchObject({ profile_id: 501, name: 'Wren Tolliver' });
    expect(answer.totals?.award_years).toBe(1);
  });

  it('on a subproject lead, whom no parent award names', async () => {
    serve(nih, {
      projects: [
        naming(10_900_001, [person('Isolde', 'Quarrowby', 521)], {
          core_project_num: 'P30CA900300',
        }),
        naming(10_900_002, [wren], { core_project_num: 'P30CA900300', subproject_id: '5001' }),
      ],
    });
    const answer = await getPortfolio({ pi_name: 'Tolliver, Wren' });
    expect(answer).toMatchObject({ status: 'resolved', investigator: { profile_id: 501 } });
    expect(answer.candidates[0]?.award_years).toBe(1);
  });
});

describe('a name as papers and CVs write it', () => {
  const quillon = person('Quillon', 'Marrowby', 801, { middle: 'T.' });
  const others = [
    person('Quillon', 'Marrowby', 802, { middle: 'Reese' }),
    person('Isaura', 'Marrowby', 803, { middle: 'T.' }),
    person('Quill', 'Marrowbyson', 804),
  ];
  const awards = [quillon, ...others].map((someone, index) =>
    naming(10_900_001 + index, [someone]),
  );
  /** The requests that looked for a name. A portfolio that follows asks by profile id. */
  const nameSearches = () => askedOf(nih).filter(({ criteria }) => 'pi_names' in criteria);

  it.each([
    'Marrowby QT',
    'QT Marrowby',
    'Marrowby, QT',
    'Marrowby Q.T.',
    'Q. T. Marrowby',
    'MARROWBY QT',
    'marrowby, qt',
    'Marrowby QT Jr',
    'Dr. Marrowby QT, MD',
  ])('finds one person by the initials in "%s", in one name search', async (pi_name) => {
    serve(nih, { projects: awards });
    const answer = await getPortfolio({ pi_name });
    expect(answer).toMatchObject({
      status: 'resolved',
      resolved_from_name: true,
      investigator: { profile_id: 801 },
      candidates: [{ profile_id: 801, name_match: 'partial' }],
    });
    expect(answer.guidance).toContain('was read as');
    expect(answer.guidance).toContain('This is the only one whose name fits it in part');
    expect(nameSearches()).toHaveLength(1);
  });

  it.each([
    { pi_name: 'Dr. Quillon T. Marrowby', said: '"Dr." was left out' },
    { pi_name: 'Quillon T. Marrowby, PhD', said: '"PhD" was left out' },
    { pi_name: 'QUILLON T. MARROWBY, M.D., PH.D.', said: '"M.D." and "PH.D." were left out' },
    { pi_name: 'Marrowby, Quillon T., MD/PhD', said: '"MD/PhD" was left out' },
  ])('finds the person behind "$pi_name" exactly', async ({ pi_name, said }) => {
    serve(nih, { projects: awards });
    const answer = await getPortfolio({ pi_name });
    expect(answer).toMatchObject({
      status: 'resolved',
      investigator: { profile_id: 801 },
      candidates: [{ profile_id: 801, name_match: 'exact' }],
    });
    expect(answer.guidance).toContain(said);
    expect(nameSearches()).toHaveLength(1);
  });

  it.each(['Marrowby, Isaura Thaddea', 'Isaura Thaddea Marrowby'])(
    'finds a first and a middle name written out in "%s", in one name search',
    async (pi_name) => {
      serve(nih, {
        projects: [
          ...awards,
          naming(10_900_041, [person('Isaura', 'Marrowby', 831, { middle: 'Thaddea' })]),
        ],
      });
      const answer = await getPortfolio({ pi_name });
      expect(answer).toMatchObject({
        status: 'resolved',
        investigator: { profile_id: 831 },
        candidates: [{ profile_id: 831, name_match: 'exact' }],
      });
      expect(nameSearches()).toHaveLength(1);
    },
  );

  it('says what was left out when several people are found, and when nobody is', async () => {
    serve(nih, { projects: awards });
    const several = await getPortfolio({ pi_name: 'Dr. Marrowby' });
    expect(several).toMatchObject({ status: 'ambiguous', candidate_count: 4 });
    expect(several.guidance).toMatch(
      /^"Dr\." was left out, so the name searched was "Marrowby"\. 4 investigators match this name, 3 of them exactly\./,
    );
    const nobody = await getPortfolio({ pi_name: 'Nobody, Ann, PhD' });
    expect(nobody).toMatchObject({ status: 'not_found', candidate_count: 0 });
    expect(nobody.guidance).toBe(
      `"PhD" was left out, so the name searched was "Nobody, Ann". ${NOT_FOUND}`,
    );
  });

  it('finds people of the same initials and nobody else', async () => {
    const twins = [
      naming(10_900_011, [person('Quade', 'Marrowby', 811)]),
      naming(10_900_012, [person('Quentin', 'Marrowby', 812, { middle: 'Thaddeus' })]),
    ];
    serve(nih, { projects: [...awards, ...twins] });
    const answer = await getPortfolio({ pi_name: 'Marrowby QT' });
    expect(answer.status).toBe('ambiguous');
    expect(answer.candidates.map((item) => [item.profile_id, item.name_match]).toSorted()).toEqual([
      [801, 'partial'],
      [811, 'partial'],
      [812, 'partial'],
    ]);
    expect(answer.guidance).toContain('3 investigators match this name, none of them exactly.');
  });

  describe('settles on the one person who has both initials on file', () => {
    /** Funded later than `quillon`, so that they would be listed first. */
    const withoutMiddle = [
      naming(10_900_021, [person('Quade', 'Marrowby', 811)], { fiscal_year: 2025 }),
      naming(10_900_022, [person('Quillan', 'Marrowby', 813)], { fiscal_year: 2024 }),
    ];

    it.each(['Marrowby QT', 'Marrowby, Q. T.', 'Q. T. Marrowby'])(
      'when the others who fit "%s" have no middle name there, and lists them',
      async (pi_name) => {
        serve(nih, { projects: [...awards, ...withoutMiddle] });
        const answer = await getPortfolio({ pi_name });
        expect(answer).toMatchObject({
          status: 'resolved',
          resolved_from_name: true,
          investigator: { profile_id: 801 },
          candidate_count: 3,
        });
        expect(answer.candidates.map((item) => [item.profile_id, item.name_match])).toEqual([
          [801, 'partial'],
          [811, 'partial'],
          [813, 'partial'],
        ]);
        expect(answer.guidance).toContain(
          'This is the only one with both initials on file, so check that it is the person meant. candidates also lists 2 with no middle name on file, who can be meant too.',
        );
        expect(answer.guidance).not.toContain('whose name');
      },
    );

    it('and keeps that person in a list cut to one', async () => {
      serve(nih, { projects: [...awards, ...withoutMiddle] });
      const answer = await getPortfolio({ pi_name: 'Marrowby QT', candidate_limit: 1 });
      expect(answer.candidates).toMatchObject([{ profile_id: 801 }]);
      expect(answer.guidance).toContain(
        '2 others have no middle name on file and can be meant too, and candidates lists 0 of them.',
      );
      expect(answer.guidance).toContain('candidate_offset 1');
      const later = await getPortfolio({ pi_name: 'Marrowby QT', candidate_offset: 1 });
      expect(later.candidates.map(({ profile_id }) => profile_id)).toEqual([811, 813]);
      expect(later.guidance).toContain('candidates lists 2 of them.');
      expect(later.investigator?.profile_id).toBe(801);
    });

    it('when a middle name is on only some of their awards', async () => {
      serve(nih, {
        projects: [
          ...awards,
          naming(10_900_023, [person('Quillon', 'Marrowby', 801)], { fiscal_year: 2025 }),
          ...withoutMiddle.slice(0, 1),
        ],
      });
      const answer = await getPortfolio({ pi_name: 'Marrowby QT' });
      expect(answer).toMatchObject({ status: 'resolved', investigator: { profile_id: 801 } });
    });

    it.each([
      {
        why: 'nobody has both',
        pi_name: 'Marrowby QT',
        people: [person('Quade', 'Marrowby', 811), person('Quillan', 'Marrowby', 813)],
      },
      {
        why: 'someone else has the letters in their name',
        pi_name: 'TOLLIVER, JO',
        people: [
          person('John', 'Tolliver', 821),
          person('James', 'Tolliver', 823, { middle: 'Owen' }),
        ],
      },
      {
        why: 'the only sure match has the letters as a name',
        pi_name: 'Tolliver JA',
        people: [person('Ja Young', 'Tolliver', 825), person('Jane', 'Tolliver', 826)],
      },
    ])('but not when $why', async ({ people, pi_name }) => {
      serve(nih, {
        projects: people.map((someone, index) => naming(10_900_031 + index, [someone])),
      });
      const answer = await getPortfolio({ pi_name });
      expect(answer).toMatchObject({ status: 'ambiguous', candidate_count: 2, ...NOBODY });
    });
  });

  describe('settles on the one person who has the typed suffix on file', () => {
    const held = (...people: ReturnType<typeof person>[]) =>
      serve(nih, {
        projects: people.map((someone, index) => naming(10_900_041 + index, [someone])),
      });

    it.each(['Tolliver III, J.', 'Tolliver, J., 3rd'])(
      'when the others who fit "%s" have none or another, and lists them',
      async (pi_name) => {
        held(
          person('John', 'Tolliver III', 831),
          person('Jane', 'Tolliver', 832),
          person('James', 'TOLLIVER, JR', 833),
        );
        const answer = await getPortfolio({ pi_name });
        expect(answer).toMatchObject({
          status: 'resolved',
          resolved_from_name: true,
          investigator: { profile_id: 831 },
          candidate_count: 3,
        });
        expect(answer.candidates[0]).toMatchObject({ profile_id: 831, name_match: 'partial' });
        const typed = pi_name.includes('III') ? 'III' : '3rd';
        expect(answer.guidance).toContain(
          `This is the only one with "${typed}" on file, so check that it is the person meant. candidates also lists 2 with no "${typed}" on file, who can be meant too.`,
        );
      },
    );

    it('and keeps that person in a list cut to one', async () => {
      held(person('John', 'Tolliver III', 831), person('Jane', 'Tolliver', 832));
      const answer = await getPortfolio({ pi_name: 'Tolliver III, J.', candidate_limit: 1 });
      expect(answer.candidates).toMatchObject([{ profile_id: 831 }]);
      expect(answer.guidance).toContain(
        '1 other has no "III" on file and can be meant too, and candidates lists 0 of them.',
      );
    });

    it('when a father and a son have the same initials', async () => {
      held(
        person('John', 'Tolliver Jr.', 834, { middle: 'Abel' }),
        person('John', 'Tolliver III', 835, { middle: 'Abel' }),
      );
      const answer = await getPortfolio({ pi_name: 'Tolliver JA III' });
      expect(answer).toMatchObject({ status: 'resolved', investigator: { profile_id: 835 } });
    });

    it('and, among several with that suffix, on the one with both initials', async () => {
      held(
        person('Jane', 'Tolliver', 832),
        person('James', 'Tolliver Jr.', 833),
        person('John', 'Tolliver Jr.', 834, { middle: 'Abel' }),
      );
      const answer = await getPortfolio({ pi_name: 'Tolliver JA Jr.' });
      expect(answer).toMatchObject({ status: 'resolved', investigator: { profile_id: 834 } });
      expect(answer.guidance).toContain(
        'This is the only one with both initials and "Jr." on file, so check that it is the person meant. candidates also lists 2 with only part of that on file, who can be meant too.',
      );
    });

    it.each([
      {
        why: 'two have it',
        pi_name: 'Tolliver Jr., J.',
        people: [
          person('James', 'Tolliver Jr.', 833),
          person('Jane', 'Tolliver', 832),
          person('John', 'TOLLIVER, JR', 834),
        ],
      },
      {
        why: 'nobody has it',
        pi_name: 'Tolliver Jr., J.',
        people: [person('James', 'Tolliver III', 833), person('Jane', 'Tolliver', 832)],
      },
      {
        why: 'someone without it has both initials, and the one with it has not',
        pi_name: 'Tolliver JA Jr.',
        people: [
          person('James', 'Tolliver Jr.', 833),
          person('John', 'Tolliver', 836, { middle: 'Abel' }),
          person('Jane', 'Tolliver', 837, { middle: 'Ada' }),
        ],
      },
    ])('but not when $why', async ({ people, pi_name }) => {
      held(...people);
      const answer = await getPortfolio({ pi_name });
      expect(answer).toMatchObject({
        status: 'ambiguous',
        candidate_count: people.length,
        ...NOBODY,
      });
    });
  });

  it('in one case still finds whoever has the letters in their name, beside the initials', async () => {
    serve(nih, {
      projects: [
        naming(10_900_001, [person('John', 'Tolliver', 821)]),
        naming(10_900_002, [person('Joseph', 'Tolliver', 822)]),
        naming(10_900_003, [person('James', 'Tolliver', 823, { middle: 'Owen' })]),
        naming(10_900_004, [person('James', 'Tolliver', 824, { middle: 'Ray' })]),
      ],
    });
    const { candidates } = await getPortfolio({ pi_name: 'TOLLIVER, JO' });
    expect(candidates.map((item) => [item.profile_id, item.name_match]).toSorted()).toEqual([
      [821, 'partial'],
      [822, 'partial'],
      [823, 'partial'],
    ]);
  });

  it.each([
    { stored: 'Marrow-Fenn', pi_name: 'Marrow Fenn, Adolfo' },
    { stored: 'Marrow Fenn', pi_name: 'Marrow-Fenn, Adolfo' },
    { stored: 'Marrow Fenn', pi_name: 'Adolfo Marrow-Fenn' },
    { stored: 'Marrow-Fenn', pi_name: 'Adolfo Marrow Fenn' },
  ])('finds $stored when written "$pi_name"', async ({ pi_name, stored }) => {
    serve(nih, { projects: [naming(10_900_001, [person('Adolfo', stored, 831)])] });
    const { candidates, guidance, status } = await getPortfolio({ pi_name });
    expect(status).toBe('resolved');
    expect(candidates).toMatchObject([{ profile_id: 831, name_match: 'exact' }]);
    expect(guidance).toBeNull();
  });

  it('is exact on a suffix only when it is on file', async () => {
    const son = naming(10_900_001, [person('Alford', 'Marrowby Jr.', 841)]);
    const father = naming(10_900_002, [person('Alford', 'Marrowby', 842)]);
    serve(nih, { projects: [son, father] });
    const both = await getPortfolio({ pi_name: 'Marrowby Jr, Alford' });
    expect(both).toMatchObject({ status: 'resolved', investigator: { profile_id: 841 } });
    expect(both.candidates.map((item) => [item.profile_id, item.name_match])).toEqual([
      [841, 'exact'],
      [842, 'partial'],
    ]);
    expect(both.guidance).toContain('only investigator named exactly "Marrowby Jr, Alford"');

    serve(nih, { projects: [father] });
    // Another year, or the answer comes from the cache.
    const alone = await getPortfolio({ pi_name: 'Alford Marrowby, Jr., MD', fiscal_years: [2023] });
    expect(alone.candidates).toMatchObject([{ profile_id: 842, name_match: 'partial' }]);
    expect(alone.guidance).toContain(
      'No investigator is named exactly "Alford Marrowby, Jr.". This is the only one whose name fits it in part, so check that it is the person meant.',
    );
  });

  it.each([
    'Marrowby QT',
    'MARROWBY QT',
    'Dr. Marrowby, Quillon T.',
    'Quillon T. Marrowby, PhD',
    'Marrowby, Quillon T, Jr',
  ])('is searched only at the organization given, as in "%s"', async (pi_name) => {
    serve(nih, {
      projects: [
        naming(10_900_001, [quillon], { organization: WESTERMOOR }),
        naming(10_900_002, [person('Quentin', 'Marrowby', 851, { middle: 'T.' })]),
      ],
    });
    const answer = await getPortfolio({ pi_name, org_name: 'WESTERMOOR' });
    expect(answer).toMatchObject({ rows_matched: 1, investigator: { profile_id: 801 } });
    expect(askedOf(nih)[0]?.criteria.org_names).toEqual(['WESTERMOOR']);
  });

  it.each(['Marrowby Q', 'Q. Marrowby', 'Quillon T. Marrowby', 'Marrowby, Quillon T.'])(
    'is read as before when nothing is left out and one letter stands alone: "%s"',
    async (pi_name) => {
      serve(nih, { projects: [naming(10_900_001, [quillon])] });
      const { guidance, status } = await getPortfolio({ pi_name });
      expect(status).toBe('resolved');
      expect(guidance).toBe(
        pi_name.includes('Quillon')
          ? null
          : `No investigator is named exactly "${pi_name}". This is the only one whose name contains every part of it, so check that it is the person meant.`,
      );
    },
  );

  describe('a short all-caps last name beside a given name filed under middle_name', () => {
    const cijiangHe = person('John', 'He', 7_529_577, { middle: 'Cijiang' });
    const cijiangAwards = [
      naming(11_428_811, [cijiangHe], {
        core_project_num: 'I01BX006837',
        fiscal_year: 2027,
        project_num: '5I01BX006837-03',
      }),
      naming(
        11_328_440,
        [{ ...cijiangHe, is_contact_pi: false }, person('Inga', 'Peter', 7_844_541)],
        {
          core_project_num: 'R01DK146762',
          fiscal_year: 2026,
          project_num: '1R01DK146762-01',
        },
      ),
    ];

    it.each(['Cijiang HE', 'HE Cijiang'])(
      'resolves John Cijiang He from "%s" as partial in one name search',
      async (pi_name) => {
        serve(nih, { projects: cijiangAwards });
        const answer = await getPortfolio({ pi_name });
        expect(answer).toMatchObject({
          status: 'resolved',
          resolved_from_name: true,
          investigator: { profile_id: 7_529_577, name: 'John Cijiang He' },
          candidates: [{ profile_id: 7_529_577, name: 'John Cijiang He', name_match: 'partial' }],
        });
        expect(answer.guidance).toContain('"HE" was read as a name and as initials.');
        expect(answer.guidance).toContain('This is the only one whose name fits it in part');
        expect(answer.text).toContain('John Cijiang He');
        expect(answer.text).toContain('7529577');
        expect(nameSearches()).toHaveLength(1);
        expect(nameSearches()[0]?.criteria.pi_names).toEqual([
          { last_name: 'Cijiang', first_name: 'H' },
          { last_name: 'HE', first_name: 'Cijiang' },
          { last_name: 'HE', middle_name: 'Cijiang' },
        ]);
      },
    );

    it('filters out substring noise on the short surname while resolving the middle-name match', async () => {
      serve(nih, {
        projects: [
          naming(11_182_609, [person('Darren', 'Lee', 10_035_233, { middle: 'James' })], {
            fiscal_year: 2025,
          }),
          naming(
            11_365_209,
            [
              person('Nicholas', 'Leeper', 8_833_018, { isContact: false, middle: 'James' }),
              person('Philip', 'Tsao', 1_912_067, { middle: 'S' }),
            ],
            { fiscal_year: 2026 },
          ),
        ],
      });
      const answer = await getPortfolio({ pi_name: 'James LEE' });
      expect(answer).toMatchObject({
        status: 'resolved',
        rows_matched: 2,
        investigator: { profile_id: 10_035_233, name: 'Darren James Lee' },
        candidates: [{ profile_id: 10_035_233, name_match: 'partial' }],
      });
      expect(nameSearches()).toHaveLength(1);
    });

    it('stays ambiguous when a person matching the initials reading also exists', async () => {
      serve(nih, {
        projects: [
          ...cijiangAwards,
          naming(11_400_001, [person('Henry', 'Cijiang', 7_529_578, { middle: 'E.' })], {
            fiscal_year: 2026,
          }),
        ],
      });
      const answer = await getPortfolio({ pi_name: 'Cijiang HE' });
      expect(answer).toMatchObject({
        ...NOBODY,
        status: 'ambiguous',
        candidate_count: 2,
      });
      expect(
        answer.candidates.map((item) => [item.profile_id, item.name_match]).toSorted(),
      ).toEqual([
        [7_529_577, 'partial'],
        [7_529_578, 'partial'],
      ]);
      expect(answer.text).toContain('John Cijiang He');
      expect(answer.text).toContain('Henry E. Cijiang');
    });

    it('returns not_found with the initials reading note when nobody matches', async () => {
      serve(nih, { projects: [] });
      const answer = await getPortfolio({ pi_name: 'Cijiang HE' });
      expect(answer).toMatchObject({
        ...NOBODY,
        status: 'not_found',
        candidate_count: 0,
        rows_matched: 0,
      });
      expect(answer.guidance).toContain('"HE" was read as a name and as initials.');
      expect(answer.guidance).toContain(NOT_FOUND);
      expect(answer.text).toContain(NOT_FOUND);
    });
  });
});

describe('a name is ambiguous', () => {
  const namesakes = [
    naming(10_900_001, [person('Wren', 'Tolliver', 531)], { fiscal_year: 2018 }),
    naming(10_900_002, [person('Wren', 'Tolliver', 532)], { fiscal_year: 2024 }),
    naming(10_900_003, [person('Wren', 'Tolliver', 533)], { fiscal_year: 2024 }),
    naming(10_900_004, [person('Wren', 'Tolliver', 533)], { fiscal_year: 2020 }),
    naming(10_900_005, [person('Wrenna', 'Tolliver', 534)], { fiscal_year: 2026 }),
    naming(10_900_006, [person('Wren', 'Tolliver', 530)], { fiscal_year: 2024 }),
  ];

  it('when several people have it, and none of them is totalled', async () => {
    serve(nih, { projects: namesakes });
    const answer = await getPortfolio({ pi_name: 'Tolliver, Wren' });
    expect(answer).toMatchObject({
      ...NOBODY,
      status: 'ambiguous',
      resolved_from_name: false,
      candidates_complete: true,
      candidate_count: 5,
      truncated: false,
    });
    // Exact first, then the latest year, then the most award-years, then the lower id.
    expect(answer.candidates.map((item) => item.profile_id)).toEqual([533, 530, 532, 531, 534]);
    expect(answer.guidance).toMatch(/profile_id/);
    expect(answer.guidance).toMatch(/more than one profile id/);
    expect(nih.requests).toHaveLength(1);
  });

  it('when nobody has it exactly and several have it in part', async () => {
    serve(nih, {
      projects: [
        naming(10_900_001, [person('Wren', 'Tolliver', 541)]),
        naming(10_900_002, [person('Wrenna', 'Tolliver', 542)]),
      ],
    });
    const { candidates, status } = await getPortfolio({ pi_name: 'Tolliver, Wre' });
    expect(status).toBe('ambiguous');
    expect(candidates.map(({ name_match }) => name_match)).toEqual(['partial', 'partial']);
  });

  it('when one person holds two profile ids, which are never merged', async () => {
    serve(nih, {
      projects: [
        naming(10_900_001, [person('Wren', 'Tolliver', 551)], { organization: WESTERMOOR }),
        naming(10_900_002, [person('Wren', 'Tolliver', 552)], { organization: WESTERMOOR }),
      ],
    });
    const { candidate_count, status } = await getPortfolio({ pi_name: 'Tolliver, Wren' });
    expect({ candidate_count, status }).toEqual({ candidate_count: 2, status: 'ambiguous' });
  });

  it('with its list cut at candidate_limit, and its count whole', async () => {
    serve(nih, { projects: namesakes });
    const answer = await getPortfolio({ pi_name: 'Tolliver, Wren', candidate_limit: 2 });
    expect(answer.candidates.map(({ profile_id }) => profile_id)).toEqual([533, 530]);
    expect({ count: answer.candidate_count, truncated: answer.truncated }).toEqual({
      count: 5,
      truncated: true,
    });
    expect(answer.guidance).toContain('candidate_offset 2');
    expect(answer).toMatchObject({ candidate_offset: 0, next_candidate_offset: 2 });
    for (const [candidate_offset, ids, next] of [
      [2, [532, 531], 4],
      [4, [534], null],
      [6, [], null],
    ] as const) {
      const page = await getPortfolio({
        pi_name: 'Tolliver, Wren',
        candidate_limit: 2,
        candidate_offset,
      });
      expect(page).toMatchObject({
        status: 'ambiguous',
        candidate_offset,
        candidate_count: 5,
        next_candidate_offset: next,
        truncated: next !== null,
        ...NOBODY,
      });
      expect(page.candidates.map(({ profile_id }) => profile_id)).toEqual(ids);
      expect(page.text).toContain(`Next candidate offset:** ${next ?? 'none'}`);
      if (candidate_offset === 2) expect(page.text).toContain('Candidates (3–4 of 5)');
      if (candidate_offset === 6) expect(page.guidance).toContain('5 candidates');
    }
  });

  it.each([-1, 0.5])(
    'rejects candidate_offset %s before looking up the name',
    async (candidate_offset) => {
      const error = await failureOf(TOOLS.portfolio, { pi_name: 'Tolliver', candidate_offset });
      expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(error.text).toContain('candidate_offset');
      expect(nih.requests).toHaveLength(0);
    },
  );

  it('with more of them than any call lists, and says how to get to the others', async () => {
    serve(nih, {
      projects: Array.from({ length: 101 }, (_, index) =>
        naming(10_900_001 + index, [person('Wren', 'Tolliver', 600 + index)]),
      ),
    });
    const answer = await getPortfolio({ pi_name: 'Tolliver, Wren', candidate_limit: 100 });
    expect(answer.candidates).toHaveLength(100);
    expect(answer).toMatchObject({ candidate_count: 101, truncated: true });
    expect(answer.guidance).not.toContain('Raise candidate_limit');
    expect(answer.guidance).toContain('candidate_offset 100');
    expect(
      (await getPortfolio({ pi_name: 'Tolliver, Wren', candidate_offset: 100 })).candidates,
    ).toMatchObject([{ profile_id: 700 }]);
  });

  it('until the caller picks a profile id', async () => {
    serve(nih, { projects: namesakes });
    const { candidates } = await getPortfolio({ pi_name: 'Tolliver, Wren' });
    const picked = await getPortfolio({
      pi_profile_id: candidates[0]?.profile_id,
      candidate_offset: 99,
    });
    expect(picked).toMatchObject({
      candidate_offset: 0,
      next_candidate_offset: null,
      status: 'resolved',
      resolved_from_name: false,
      candidates_complete: null,
      rows_matched: null,
      rows_read: null,
      candidates: [],
      candidate_count: 0,
      investigator: { profile_id: 533 },
      totals: { award_years: 2 },
    });
    expect(picked.guidance).toBeNull();
  });
});

describe('people without a profile id', () => {
  const unnamed = person('Wren', 'Tolliver', null);

  it('are counted in the guidance and merged into nobody', async () => {
    serve(nih, {
      projects: [
        naming(10_900_001, [wren]),
        naming(10_900_002, [unnamed], { fiscal_year: 1990 }),
        naming(10_900_003, [unnamed, person('Wren', 'Tolliver', null)], { fiscal_year: 1991 }),
      ],
    });
    const answer = await getPortfolio({ pi_name: 'Tolliver, Wren' });
    expect(answer).toMatchObject({ status: 'resolved', rows_matched: 3, candidate_count: 1 });
    expect(answer.candidates[0]).toMatchObject({ profile_id: 501, award_years: 1 });
    expect(answer.totals?.award_years).toBe(1);
    // Two rows, although one of them names the person twice.
    expect(answer.guidance).toMatch(/2 award-years without a profile id/);
  });

  it('are not a candidate even when nobody else matches', async () => {
    serve(nih, { projects: [naming(10_900_002, [unnamed], { fiscal_year: 1990 })] });
    const answer = await getPortfolio({ pi_name: 'Tolliver, Wren' });
    expect(answer).toMatchObject({
      ...NOBODY,
      status: 'not_found',
      candidates: [],
      candidate_count: 0,
      rows_matched: 1,
    });
    expect(answer.guidance).toContain(NOT_FOUND);
    expect(answer.guidance).toMatch(/1 award-year without a profile id/);
  });

  it('do not disturb a match when they have another name', async () => {
    serve(nih, { projects: [naming(10_900_001, [wren, person('Isolde', 'Quarrowby', null)])] });
    expect((await getPortfolio({ pi_name: 'Tolliver' })).guidance).toBeNull();
  });
});

describe('a name on more rows than are read', () => {
  /** Rows that all name one person, exactly. */
  const crowd = (count: number) =>
    Array.from({ length: count }, (_, index) => naming(11_000_000 + index, [wren]));

  it('never resolves above 2,500, however good the match', async () => {
    serve(nih, { projects: crowd(2501) });
    const answer = await getPortfolio({ pi_name: 'Tolliver, Wren' });
    expect(answer).toMatchObject({
      ...NOBODY,
      status: 'ambiguous',
      resolved_from_name: false,
      candidates_complete: false,
      rows_matched: 2501,
      rows_read: 2500,
      candidate_count: 1,
    });
    for (const way of ['first name', 'org_name', 'fiscal_years']) {
      expect(answer.guidance).toContain(way);
    }
    // Subprojects are among the rows this counted, and a search leaves them out unless told otherwise.
    expect(answer.guidance).toContain(
      'To list every match instead, walk nihreporter_search_projects with pi_name, include_subprojects true, and sort "appl_id"; its rows carry profile ids.',
    );
    // Newest applications first, so the people still being funded are among those seen.
    expect(nih.requests.map(({ body }) => [body.offset, body.sort_field, body.sort_order])).toEqual(
      [0, 500, 1000, 1500, 2000].map((offset) => [offset, 'appl_id', 'desc']),
    );
  });

  it('stays ambiguous on the last page of an incomplete read', async () => {
    serve(nih, {
      projects: [...crowd(2500), naming(11_003_000, [person('Wren', 'Tolliver', 999)])],
    });
    const page = await getPortfolio({ pi_name: 'Tolliver, Wren', candidate_offset: 1 });
    expect(page).toMatchObject({
      status: 'ambiguous',
      candidates_complete: false,
      candidates: [{ profile_id: 999 }],
      next_candidate_offset: null,
      truncated: false,
    });
    expect(page.guidance).toContain('people can be missing');
  });

  it('resolves at 2,500', async () => {
    serve(nih, { projects: crowd(2500) });
    const answer = await getPortfolio({ pi_name: 'Tolliver, Wren', project_limit: 1 });
    expect(answer).toMatchObject({
      status: 'resolved',
      candidates_complete: true,
      rows_matched: 2500,
      rows_read: 2500,
    });
  });

  it('is walked a few years at a time when a search cannot reach all of them', async () => {
    const answerFor = async (total: number) => {
      nih.projects(({ body }) => ({
        body: {
          meta: { total },
          results: Array.from({ length: 500 }, (_, index) => ({
            appl_id: 12_000_000 - body.offset - index,
            fiscal_year: 2024,
            principal_investigators: [wren],
          })),
        },
      }));
      return (await getPortfolio({ pi_name: 'Tolliver', org_name: `ORG ${total}` })).guidance;
    };
    expect(await answerFor(15_000)).not.toContain('a few fiscal_years at a time');
    expect(await answerFor(15_001)).toContain(
      'with pi_name, include_subprojects true, and sort "appl_id", a few fiscal_years at a time since a search reaches only its first 15,000 rows; its rows carry profile ids.',
    );
  });

  it('is not called missing when nobody seen so far fits', async () => {
    nih.projects(({ body }) => ({
      body: {
        meta: { total: 12_248 },
        results: Array.from({ length: 500 }, (_, index) => ({
          appl_id: 12_000_000 - body.offset - index,
          fiscal_year: 2024,
          principal_investigators: [person('Isolde', 'Quarrowby', 521)],
        })),
      },
    }));
    const answer = await getPortfolio({ pi_name: 'Tolliver' });
    expect(answer).toMatchObject({ status: 'ambiguous', candidates: [], rows_matched: 12_248 });
    expect(answer.guidance).not.toContain(NOT_FOUND);
  });
});

describe('a name nobody has', () => {
  it('is not found, which is a result', async () => {
    serve(nih, { projects: [naming(10_900_001, [wren])] });
    const answer = await getPortfolio({ pi_name: 'Nobody, Ann' });
    expect(answer).toMatchObject({
      ...NOBODY,
      status: 'not_found',
      guidance: NOT_FOUND,
      resolved_from_name: false,
      candidates_complete: true,
      rows_matched: 0,
      rows_read: 0,
      candidates: [],
      candidate_count: 0,
      truncated: false,
    });
  });

  it('at an organization can be filed under another one', async () => {
    serve(nih, { projects: [naming(10_900_001, [wren])] });
    const { guidance, status } = await getPortfolio({
      pi_name: 'Tolliver',
      org_name: 'OREGANO COAST',
    });
    expect(status).toBe('not_found');
    expect(guidance).toMatch(/under another name.*org_name/);
  });

  it('nor an id nobody has', async () => {
    serve(nih, { projects: [naming(10_900_001, [wren])] });
    const answer = await getPortfolio({ pi_profile_id: 599 });
    expect(answer).toMatchObject({
      ...NOBODY,
      status: 'not_found',
      resolved_from_name: false,
      candidates_complete: null,
      rows_matched: null,
      rows_read: null,
      candidates: [],
    });
    expect(answer.guidance).toContain('599');
    expect(nih.requests).toHaveLength(1);
  });
});

describe('org_name and fiscal_years', () => {
  const rows = [
    naming(10_900_001, [person('Wren', 'Tolliver', 561)], {
      award_amount: 100_000,
      organization: WESTERMOOR,
    }),
    naming(10_900_002, [person('Wren', 'Tolliver', 561)], {
      award_amount: 40_000,
      fiscal_year: 2015,
    }),
    naming(10_900_003, [person('Wren', 'Tolliver', 562)], { fiscal_year: 2015 }),
  ];

  it('narrow the search for the person and not the portfolio', async () => {
    serve(nih, { projects: rows });
    const answer = await getPortfolio({
      fiscal_years: [2023, 2024],
      org_name: 'westermoor',
      pi_name: 'Tolliver, Wren',
    });
    expect(answer).toMatchObject({
      status: 'resolved',
      rows_matched: 1,
      investigator: { profile_id: 561 },
      totals: { award_years: 2, total_award_amount: 140_000 },
    });
    expect(answer.guidance).toContain('org_name');
    expect(answer.guidance).toContain('fiscal_years');
    expect(answer.guidance).toContain("covers all of the person's awards");
    // The candidate's own columns are the narrowed search's, next to totals that are not.
    expect(answer.candidates[0]).toMatchObject({ award_years: 1, first_fiscal_year: 2023 });
    expect(answer.guidance).toContain(
      'org_name and fiscal_years only narrowed the name search, so candidates counts only the award-years inside it',
    );
    expect(askedOf(nih).map(({ criteria }) => criteria)).toEqual([
      {
        exclude_subprojects: false,
        fiscal_years: [2023, 2024],
        org_names: ['westermoor'],
        pi_names: [{ first_name: 'Wren', last_name: 'Tolliver' }],
      },
      { exclude_subprojects: false, pi_profile_ids: [561] },
      { core_project_nums: ['R01CA900001', 'R01CA900002'] },
    ]);
  });

  it.each([
    { given: { org_name: 'WESTERMOOR' }, named: 'org_name', unnamed: 'fiscal_years' },
    { given: { fiscal_years: [2023] }, named: 'fiscal_years', unnamed: 'org_name' },
  ])('are named in the guidance only when given: $named', async ({ given, named, unnamed }) => {
    serve(nih, { projects: rows });
    const { guidance } = await getPortfolio({ pi_name: 'Tolliver, Wren', ...given });
    expect(guidance).toContain(named);
    expect(guidance).not.toContain(unnamed);
  });

  it.each([{ org_name: 'WESTERMOOR' }, { fiscal_years: [2023] }])(
    'conflict with a profile id: %j',
    async (given) => {
      const { data } = await failureOf(TOOLS.portfolio, { pi_profile_id: 561, ...given });
      expect(data.reason).toBe('conflicting_filters');
      expect(nih.requests).toHaveLength(0);
    },
  );
});

describe('candidates', () => {
  it('are described by the organizations of the awards they are the contact of', async () => {
    const host = person('Isolde', 'Quarrowby', 521);
    const at = (name: string, code: string) => ({ organization: organization(name, code) });
    serve(nih, {
      projects: [
        naming(10_900_001, [wren], { ...at('FIRST COLLEGE', '1'), fiscal_year: 2010 }),
        naming(10_900_002, [wren], { ...at('SECOND COLLEGE', '2'), fiscal_year: 2014 }),
        naming(10_900_003, [wren], { ...at('THIRD COLLEGE', '3'), fiscal_year: 2018 }),
        // Renamed since: one organization, under its latest name.
        naming(10_900_004, [wren], { ...at('THIRD UNIVERSITY', '3'), fiscal_year: 2019 }),
        naming(10_900_005, [wren], { ...at('FOURTH COLLEGE', '4'), fiscal_year: 2020 }),
        // Where the contact works, which is not where this person does.
        naming(10_900_006, [host, { ...wren, is_contact_pi: false }], {
          ...at('HOST UNIVERSITY', '5'),
          fiscal_year: 2025,
          is_active: true,
        }),
        naming(10_900_007, [host, person('Bram', 'Tolliver', 571, { isContact: false })], {
          ...at('HOST UNIVERSITY', '5'),
          fiscal_year: 2025,
        }),
      ],
    });
    const { candidates } = await getPortfolio({ pi_name: 'Tolliver' });
    expect(candidates).toEqual([
      {
        profile_id: 501,
        name: 'Wren Tolliver',
        name_match: 'exact',
        organizations: ['FOURTH COLLEGE', 'THIRD UNIVERSITY', 'SECOND COLLEGE'],
        organizations_as_contact: true,
        first_fiscal_year: 2010,
        last_fiscal_year: 2025,
        award_years: 6,
        has_active_award: true,
      },
      {
        profile_id: 571,
        name: 'Bram Tolliver',
        name_match: 'exact',
        organizations: ['HOST UNIVERSITY'],
        organizations_as_contact: false,
        first_fiscal_year: 2025,
        last_fiscal_year: 2025,
        award_years: 1,
        has_active_award: false,
      },
    ]);
  });
});

describe('input', () => {
  it.each([
    { name: 'both an id and a name', input: { pi_name: 'Tolliver', pi_profile_id: 501 } },
    { name: 'neither', input: {} },
    { name: 'a blank name', input: { pi_name: '  ' } },
    { name: 'an organization alone', input: { org_name: 'WESTERMOOR' } },
  ])('with $name asks for exactly one', async ({ input }) => {
    const { data } = await failureOf(TOOLS.portfolio, input);
    expect(data.reason).toBe('one_selector_required');
    expect(nih.requests).toHaveLength(0);
  });

  it.each(['123', '-', ',', '. ,'])('refuses "%s" as a name', async (pi_name) => {
    const { data } = await failureOf(TOOLS.portfolio, { pi_name });
    expect(data.reason).toBe('invalid_name');
    expect(nih.requests).toHaveLength(0);
  });

  it.each(['*', '-', '.', '---'])(
    'refuses punctuation-only org_name "%s" with invalid_filter',
    async (org_name) => {
      const { data, text } = await failureOf(TOOLS.portfolio, { pi_name: 'Tolliver', org_name });
      expect(data.reason).toBe('invalid_filter');
      expect(data.recovery?.hint).toContain('nihreporter_get_pi_portfolio');
      expect(text).toContain('nihreporter_get_pi_portfolio');
      expect(nih.requests).toHaveLength(0);
    },
  );
});
