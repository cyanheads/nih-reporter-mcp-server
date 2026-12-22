/**
 * @fileoverview Investigator names as callers type them: the criterion NIH is sent, and which of the people it
 * finds are the one meant. NIH matches parts of names, so most of what it returns is somebody else.
 * @module tests/mcp-server/tools/investigator-name.test
 */

import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseInvestigatorName } from '@/mcp-server/tools/investigator-name.js';
import type { NameCriterion } from '@/services/reporter/types.js';

type Part = string | null | undefined;

/** How a typed name fits a person on an award. */
const matchOf = (typed: string, [first_name, middle_name, last_name]: [Part, Part, Part]) =>
  parseInvestigatorName(typed).match({ first_name, last_name, middle_name });

describe('what NIH is sent', () => {
  it.each<[string, NameCriterion]>([
    ['Marrowby, Quillon', { last_name: 'Marrowby', first_name: 'Quillon' }],
    ['Marrowby,Quillon', { last_name: 'Marrowby', first_name: 'Quillon' }],
    ['Marrowby, Quillon T', { last_name: 'Marrowby', first_name: 'Quillon', middle_name: 'T' }],
    ['Marrowby, Quillon T.', { last_name: 'Marrowby', first_name: 'Quillon', middle_name: 'T' }],
    // Only a single letter is an initial. A longer word can be the second half of a first name.
    ['Marrowby, Quillon Thaddeus', { last_name: 'Marrowby', first_name: 'Quillon Thaddeus' }],
    ['Marrowby, Q. T.', { last_name: 'Marrowby', first_name: 'Q', middle_name: 'T' }],
    ['Marrowby, Q.T.', { last_name: 'Marrowby', first_name: 'Q', middle_name: 'T' }],
    ['Marrowby, Q.', { last_name: 'Marrowby', first_name: 'Q' }],
    ['van der Marrow, Quillon', { last_name: 'van der Marrow', first_name: 'Quillon' }],
    ['Marrowby', { last_name: 'Marrowby' }],
    ['  Marrowby  ', { last_name: 'Marrowby' }],
    ['Marrowby,', { last_name: 'Marrowby' }],
    ['Marrowby, ', { last_name: 'Marrowby' }],
    [', Quillon', { first_name: 'Quillon' }],
    ['Quillon Marrowby', { any_name: 'Quillon Marrowby' }],
    ['Quillon   T.  Marrowby', { any_name: 'Quillon T Marrowby' }],
    ['Q.T. Marrowby', { any_name: 'Q T Marrowby' }],
    ['Marrowby,  Quillon   Reese', { last_name: 'Marrowby', first_name: 'Quillon Reese' }],
    ["O'Marrow, Anne-Lise", { last_name: "O'Marrow", first_name: 'Anne-Lise' }],
    ['Marrowby-Fenn', { last_name: 'Marrowby-Fenn' }],
    ['Márquel, Zoë', { last_name: 'Márquel', first_name: 'Zoë' }],
    ['Łuszko', { last_name: 'Łuszko' }],
  ])('for %j', (typed, criterion) => {
    expect(parseInvestigatorName(typed).criterion).toEqual(criterion);
  });
});

describe('invalid_name', () => {
  it.each(['', '   ', ',', ' , ', '.', '12345', '99000001, 12', '-', "'", '?!'])(
    'is raised for %j, which would match every award',
    (typed) => {
      let error: unknown;
      try {
        parseInvestigatorName(typed);
      } catch (thrown) {
        error = thrown;
      }
      expect(error).toBeInstanceOf(McpError);
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'invalid_name' },
      });
    },
  );

  it('leaves the recovery text to the tool, which names itself in it', () => {
    expect(() => parseInvestigatorName('?')).toThrow(
      expect.objectContaining({ data: { reason: 'invalid_name' } }),
    );
  });
});

describe('a name typed with a comma, or a last name alone', () => {
  it.each<[string, [Part, Part, Part]]>([
    ['Marrowby, Quillon', ['Quillon', '', 'Marrowby']],
    ['MARROWBY, QUILLON', ['Quillon', null, 'Marrowby']],
    // The middle name was not given, so it cannot count against the match.
    ['Marrowby, Quillon', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['Marrowby, Quillon T.', ['Quillon', 'T.', 'Marrowby']],
    ['Marrowby, Quillon T', ['Quillon', 'T', 'Marrowby']],
    ['Marrowby', ['Quillon', '', 'Marrowby']],
    [', Quillon', ['Quillon', '', 'Marrowby']],
    ['Márquel, Zoë', ['Zoe', '', 'Marquel']],
    ['Marquel, Zoe', ['Zoë', '', 'Márquel']],
    ['Marrowby, Quillon Reese', ['Quillon  Reese', '', 'Marrowby']],
    ["O'Marrow, Anne-Lise", ['ANNE-LISE', null, "O'MARROW"]],
  ])('is exact: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBe('exact');
  });

  it.each<[string, [Part, Part, Part]]>([
    ['Marrow, Quillon', ['Quillon', '', 'Marrowby']],
    ['Marrowby, Quill', ['Quillon', '', 'Marrowby']],
    ['Marrowby, Q.', ['Quillon', '', 'Marrowby']],
    ['Marrowby, Quillon T', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['rowb', [null, null, 'Marrowby']],
  ])('is partial: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBe('partial');
  });

  it.each<[string, [Part, Part, Part]]>([
    ['Marrowby, Quillon', ['Isaura', '', 'Marrowby']],
    ['Marrowby, Quillon', [null, null, 'Marrowby']],
    ['Marrowby, Quillon', ['Marrowby', '', 'Quillon']],
    ['Marrowby, Quillon T', ['Quillon', null, 'Marrowby']],
    ['Marrowby, Quillon T', ['Quillon', undefined, 'Marrowby']],
    ['Marrowby, Quillon T', ['Quillon', 'Reese', 'Marrowby']],
    ['Marrowby', ['Marrowby', '', 'Fennimuir']],
    ['Marrowby', [null, null, null]],
    ['Marrowby', [undefined, undefined, undefined]],
  ])('is no match: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBeNull();
  });
});

describe('several words without a comma', () => {
  it.each<[string, [Part, Part, Part]]>([
    ['Quillon Marrowby', ['Quillon', '', 'Marrowby']],
    ['quillon  marrowby', ['Quillon', null, 'Marrowby']],
    ['Marrowby Quillon', ['Quillon', '', 'Marrowby']],
    ['Quillon Marrowby', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['Quillon Thaddeus Marrowby', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['Quillon T. Marrowby', ['Quillon', 'T', 'Marrowby']],
    ['Marrowby Quillon Thaddeus', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['Zoë Márquel', ['Zoe', '', 'Marquel']],
    ['Quillon van der Marrow', ['Quillon', '', 'Van der  Marrow']],
  ])('are exact: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBe('exact');
  });

  it.each<[string, [Part, Part, Part]]>([
    ['Quill Marrowby', ['Quillon', '', 'Marrowby']],
    ['Quillon T Marrowby', ['Quillon', 'Thaddeus', 'Marrowby']],
    ['Thaddeus Marrowby', ['Quillon', 'Thaddeus', 'Marrowby']],
  ])('are partial: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBe('partial');
  });

  it.each<[string, [Part, Part, Part]]>([
    ['Quillon Marrowby', ['Isaura', '', 'Marrowby']],
    ['Quillon Marrowby', [null, null, 'Marrowby']],
    ['Quillon T Marrowby', ['Quillon', '', 'Marrowby']],
    ['Quillon Marrowby', [null, null, null]],
  ])('are no match: %j on %j', (typed, person) => {
    expect(matchOf(typed, person)).toBeNull();
  });
});

describe('any name', () => {
  const word = fc.string({
    unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzéüñç'),
    minLength: 2,
    maxLength: 9,
  });
  const person = fc.record({ first: word, last: word });
  const gap = fc.constantFrom(' ', '  ', '\t');
  const bare = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();

  it('fits its own owner exactly, in either order, whatever the case, accents, and spaces', () => {
    fc.assert(
      fc.property(person, gap, ({ first, last }, between) => {
        const owner: [Part, Part, Part] = [bare(first), null, bare(last)];
        for (const typed of [
          `${last},${between}${first}`,
          `${first}${between}${last}`,
          `${last}${between}${first}`,
        ]) {
          expect(matchOf(typed, owner)).toBe('exact');
        }
      }),
    );
  });

  it('never becomes a criterion without a letter, which NIH would answer with every award', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: 'binary' })), (typed) => {
        let criterion: NameCriterion;
        try {
          ({ criterion } = parseInvestigatorName(typed));
        } catch (error) {
          expect(error).toMatchObject({ data: { reason: 'invalid_name' } });
          expect(typed).not.toMatch(/\p{L}/u);
          return;
        }
        const parts = Object.values(criterion);
        expect(parts.length).toBeGreaterThan(0);
        for (const part of parts) expect(part).toMatch(/\p{L}/u);
      }),
    );
  });
});
