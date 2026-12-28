/**
 * @fileoverview Source text and dollar amounts as Markdown: nothing in a value becomes syntax, and nothing
 * in it is lost.
 * @module tests/mcp-server/tools/markdown-text.test
 */

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { blockQuote, cell, inline, table, usd, yesNo } from '@/mcp-server/tools/markdown-text.js';
import { cellsOf, HOSTILE_LINES, LINE_BREAKS, readBack } from '../../helpers/markdown.js';

describe.each([
  { name: 'inline', write: inline },
  { name: 'cell', write: cell },
])('$name', ({ write }) => {
  it.each(HOSTILE_LINES)('keeps $name inert', ({ raw, inert }) => {
    expect(write(raw)).toBe(inert);
    expect(readBack(write(raw))).toBe(raw);
  });

  it.each(LINE_BREAKS)('stays on one line over a $name', ({ char }) => {
    expect(write(`one${char}# two`)).toBe('one # two');
  });

  it('writes runs of whitespace as one space and drops it at the ends', () => {
    expect(write(' \t NORTH  LAKEHOLLOW \n\n STATE\u00a0')).toBe('NORTH LAKEHOLLOW STATE');
  });

  it.each([null, undefined, '', '  ', '\n\u2028'])('reads %j as not reported', (value) => {
    expect(write(value)).toBe('not reported');
  });

  it('leaves ordinary text as it is', () => {
    for (const text of ['5R01CA900001-03', '2024-02-14', "WOMEN'S HOSPITAL (WEST) & CO., 3.5%"]) {
      expect(write(text)).toBe(text);
    }
  });

  it('never decodes entities or private-use characters in echoed caller text', () => {
    for (const raw of ['&lt;5%', '5&#61549;g', 'TNF\uf061', '\x91quoted\x92']) {
      expect(readBack(write(raw))).toBe(raw);
    }
    expect(write('one\u0085two')).toBe('one two');
  });
});

describe('cell', () => {
  it('fills exactly one cell of a row, whatever is in the value', async () => {
    const hostile = fc
      .array(fc.constantFrom('|', '\\', '`', '*', ' ', '\n', '\u2028', 'a'), { maxLength: 12 })
      .map((parts) => parts.join(''));
    await fc.assert(
      fc.property(hostile, hostile, (first, second) => {
        const row = `| ${cell(first)} | ${cell(second)} |`;
        expect(cellsOf(row)).toEqual([cell(first), cell(second)]);
        expect(row).not.toMatch(/[\n\u2028]/);
      }),
    );
  });
});

describe('blockQuote', () => {
  it.each(HOSTILE_LINES)('keeps $name inert on any line', ({ raw, inert }) => {
    expect(blockQuote(`Before.\n${raw}`)).toEqual(['> Before.', `> ${inert}`]);
    expect(blockQuote(raw)).toEqual([`> ${inert}`]);
  });

  it.each(LINE_BREAKS)('quotes the line after a $name', ({ char }) => {
    expect(blockQuote(`one${char}# two`)).toEqual(['> one', '> \\# two']);
  });

  it('keeps paragraphs apart inside one quote', () => {
    expect(blockQuote('First.\n\nSecond.\n   \nThird.')).toEqual([
      '> First.',
      '>',
      '> Second.',
      '>',
      '> Third.',
    ]);
  });
});

describe('usd', () => {
  it.each([
    { value: 1_234, text: '$1,234' },
    { value: 16_000_000_000, text: '$16,000,000,000' },
    { value: 1, text: '$1' },
    { value: 0, text: '$0' },
    { value: 100.5, text: '$100.50' },
    { value: null, text: 'not reported' },
  ])('writes $value as $text', ({ value, text }) => {
    expect(usd(value)).toBe(text);
  });
});

describe('yesNo', () => {
  it.each([
    { value: true, text: 'yes' },
    { value: false, text: 'no' },
    { value: null, text: 'not reported' },
  ])('writes $value as $text', ({ value, text }) => {
    expect(yesNo(value)).toBe(text);
  });
});

describe('table', () => {
  it('writes a heading, a rule, and one line for each row, then ends with a blank line', () => {
    expect(
      table(
        ['Year', 'Title'],
        [
          ['2023', cell('left | right')],
          ['2024', cell(null)],
        ],
      ),
    ).toEqual([
      '| Year | Title |',
      '| --- | --- |',
      '| 2023 | left \\| right |',
      '| 2024 | not reported |',
      '',
    ]);
  });

  it('is nothing at all without rows', () => {
    expect(table(['Year', 'Title'], [])).toEqual([]);
  });
});
