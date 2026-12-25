/**
 * @fileoverview Source text and dollar amounts as Markdown that reads back as the value it stands for.
 * @module mcp-server/tools/markdown-text
 */

import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { collapseWhitespace } from '@/services/funding/source-text.js';

/** What a null reads as in `content[]`. */
export const NOT_REPORTED = 'not reported';

/** Every character a reader may start a new line at, not just the two that CommonMark does. */
export const LINE_BREAK = /\r\n|[\n\r\v\f\u{85}\u{2028}\u{2029}]/u;

/** Whole numbers with thousands separators, for prose. A value that is data stays as it is. */
export const integer = new Intl.NumberFormat('en-US');

/** Joins names for prose, as in "A, B, and C". */
export const allOf = new Intl.ListFormat('en-US', { type: 'conjunction' });

/** Joins alternatives for prose, as in "A, B, or C". */
export const anyOf = new Intl.ListFormat('en-US', { type: 'disjunction' });

const DOLLARS = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  trailingZeroDisplay: 'stripIfInteger',
});

/** `value` escaped on one line, with each run of whitespace as a single space, or "not reported" when it is null or blank. */
export function inline(value: string | null | undefined): string {
  const line = collapseWhitespace(value);
  return line ? escapeMarkdownInline(line) : NOT_REPORTED;
}

/**
 * {@link inline} for a table cell. The same escape is enough there: it writes `\|` as `\\\|`, so a backslash
 * in the value can't free the pipe after it to end the cell.
 */
export function cell(value: string | null | undefined): string {
  return inline(value);
}

/**
 * The lines of a block quote holding `value` whole, each one escaped and quoted. Follow it with a blank line,
 * or the next line joins the quote.
 */
export function blockQuote(value: string): string[] {
  return value
    .split(LINE_BREAK)
    .map((line) => (line.trim() === '' ? '>' : `> ${escapeMarkdownInline(line)}`));
}

/** Whole dollars as "$1,234", with cents only when there are any, or "not reported" for null. */
export function usd(value: number | null): string {
  return value === null ? NOT_REPORTED : DOLLARS.format(value);
}

/** A yes-or-no value as a word, or "not reported" for null. */
export function yesNo(value: boolean | null): string {
  if (value === null) return NOT_REPORTED;
  return value ? 'yes' : 'no';
}

/** A table and the blank line that ends it, or nothing at all without rows. The cells are already Markdown. */
export function table(headers: readonly string[], rows: readonly (readonly string[])[]): string[] {
  if (rows.length === 0) return [];
  const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  return [line(headers), line(headers.map(() => '---')), ...rows.map(line), ''];
}
