/**
 * @fileoverview Source text that would become Markdown syntax if it were printed as it is, and the few reading
 * rules a test needs to see that it didn't.
 * @module tests/helpers/markdown
 */

/** One-line values, each with the only form in which it reads as itself wherever it stands. */
export const HOSTILE_LINES = [
  { name: 'a pipe', raw: 'left | right', inert: 'left \\| right' },
  // Escaping the pipe alone gives `\\|`: an escaped backslash, then a pipe free to end the cell.
  { name: 'a pipe behind a backslash', raw: 'left \\| right', inert: 'left \\\\\\| right' },
  { name: 'asterisks', raw: '*soft* and **loud**', inert: '\\*soft\\* and \\*\\*loud\\*\\*' },
  { name: 'backticks', raw: 'run `code` now', inert: 'run \\`code\\` now' },
  { name: 'raw HTML', raw: 'a <b>bold</b> claim', inert: 'a \\<b>bold\\</b> claim' },
  {
    name: 'a link',
    raw: 'see [this](https://attacker.example/x)',
    inert: 'see \\[this\\](https://attacker.example/x)',
  },
  { name: 'a leading #', raw: '# Not a heading', inert: '\\# Not a heading' },
  { name: 'a leading >', raw: '> Not a quote', inert: '\\> Not a quote' },
] as const;

/** Every break a reader may start a new line at. */
export const LINE_BREAKS = [
  { name: 'LF', char: '\n' },
  { name: 'CR', char: '\r' },
  { name: 'CRLF', char: '\r\n' },
  { name: 'vertical tab', char: '\v' },
  { name: 'form feed', char: '\f' },
  { name: 'U+0085', char: '\u0085' },
  { name: 'U+2028', char: '\u2028' },
  { name: 'U+2029', char: '\u2029' },
] as const;

/** The cells of a table row. A pipe ends a cell unless a backslash that isn't escaped itself stands before it. */
export function cellsOf(row: string): string[] {
  return (row.match(/(?:\\.|[^|\\])+/g) ?? []).map((cell) => cell.trim());
}

/** Escaped text as its reader sees it: a backslash before ASCII punctuation is dropped. */
export function readBack(markdown: string): string {
  return markdown.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

/** `content[]` as one string, with Markdown escapes taken out so that it can be compared with the values. */
export function textOf({
  content,
}: {
  content: readonly { text?: string; type: string }[];
}): string {
  return readBack(content.map((block) => (block.type === 'text' ? block.text : '')).join('\n'));
}

/** The value after each `**Label:**` of a list, read back, so that a value under the wrong label shows. */
export function labelledValues(markdown: string): Record<string, string> {
  return Object.fromEntries(
    Array.from(
      markdown.matchAll(/\*\*([^*\n]+):\*\* (.+?)(?= · \*\*|$)/gm),
      ([, label = '', value = '']) => [label, readBack(value)],
    ),
  );
}

/** How many times `part` occurs in `text`. */
export function countOf(text: string, part: string): number {
  return text.split(part).length - 1;
}
