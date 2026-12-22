/**
 * @fileoverview Which award-year a project is described by, and how a person's name is put together.
 * @module tests/services/funding/describing-awards.test
 */

import { describe, expect, it } from 'vitest';
import { latestFirst, personName } from '@/services/funding/award-row.js';
import { upstreamRow } from '../../helpers/award-rows.js';

const row = (appl_id: number, fiscal_year: number, award_type: string | null) =>
  upstreamRow({ appl_id, award_type, fiscal_year });

describe('latestFirst', () => {
  it('puts the latest year first, then a base award over a supplement, then the highest appl_id', () => {
    const inOrder = [
      row(5, 2024, '3'),
      row(4, 2023, '7'),
      row(2, 2023, null),
      row(9, 2023, '3'),
      row(8, 2023, '3'),
      row(99, 1999, '1'),
    ];
    const shuffled = [3, 0, 5, 2, 4, 1].map((index) => inOrder[index] ?? row(0, 0, null));
    expect(shuffled.toSorted(latestFirst).map(({ appl_id }) => appl_id)).toEqual([
      5, 4, 2, 9, 8, 99,
    ]);
  });
});

describe('personName', () => {
  it.each([
    { parts: ['Wren', 'Ada', 'Tolliver'], name: 'Wren Ada Tolliver' },
    { parts: ['Wren', '', 'Tolliver'], name: 'Wren Tolliver' },
    { parts: [' José  Luis ', null, 'de  la Munárriz'], name: 'José Luis de la Munárriz' },
    { parts: [null, null, 'Tolliver'], name: 'Tolliver' },
    { parts: ['', ' ', null], name: null },
    { parts: [undefined, undefined, undefined], name: null },
  ])('makes $name of $parts', ({ name, parts: [first_name, middle_name, last_name] }) => {
    expect(personName({ first_name, last_name, middle_name })).toBe(name);
  });
});
