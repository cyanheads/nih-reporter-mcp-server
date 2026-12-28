/**
 * @fileoverview Optional inputs that read a blank as unset, and lists that also accept a lone entry or JSON
 * text. A number sent for text, or the reverse, is left to the framework, which repairs it when a parse fails.
 * @module mcp-server/tools/optional-input
 */

import { z } from '@cyanheads/mcp-ts-core';

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && !value.trim());
}

/** More accents on one letter than any language writes: Unicode's stream-safe format allows 30. */
const ACCENT_PILE = /(\p{M}{31,})/u;

/**
 * Text with each accent joined to its letter (NFC), since the source finds nothing under an `ö` typed as `o` and
 * a separate accent. A pile of accents stays as typed, which keeps the cost in line with the length of the text.
 */
function composeAccents(text: string): string {
  return text
    .split(ACCENT_PILE)
    .map((part, index) => (index % 2 === 0 ? part.normalize('NFC') : part))
    .join('');
}

/**
 * Text as the source reads it: accents joined to their letters, and typeset quotes and hyphens as typed ones,
 * which are all it accepts.
 */
export function plainPunctuation(text: string): string {
  return composeAccents(text)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2013\u2212]/g, '-');
}

/** In identifiers and organization names an em dash can stand for a hyphen. In search prose it can separate clauses. */
export function identifierHyphens(value: string): string {
  return value.replaceAll('—', '-');
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Text trimmed and in plain punctuation, a blank as undefined, and anything else for the schema to judge. */
function readText(value: unknown): unknown {
  if (isBlank(value)) return;
  return typeof value === 'string' ? plainPunctuation(value.trim()) : value;
}

/**
 * A list from a list, a lone entry, or either one as JSON text, which a list of strings would otherwise accept
 * as one string. Undefined when nothing but blanks is left.
 */
function readList(value: unknown): unknown {
  const isJson = typeof value === 'string' && /^\s*[[{]/.test(value);
  const list = isJson ? parseJson(value) : value;
  const entries = (Array.isArray(list) ? list : [list])
    .map(readText)
    .filter((entry) => entry !== undefined);
  return entries.length > 0 ? entries : undefined;
}

/**
 * Reads a blank as unset before `schema` sees it. Give `schema` its `.optional()` or `.default()`, and put
 * `.describe()` on the result. Not for a number or a boolean, which would lose the framework's repair of
 * `"15"` and `"true"`.
 */
export function blankAsUnset<S extends z.ZodType>(schema: S) {
  return z.preprocess((value) => (isBlank(value) ? undefined : value), schema);
}

/** Optional text, trimmed and in plain punctuation. */
export function optionalText(description: string) {
  return z.preprocess(readText, z.string().optional()).describe(description);
}

interface ListOptions {
  description: string;
  itemDescription: string;
  max: number;
}

/** An optional list. Blank entries are dropped, and a list with nothing else in it is unset. */
export function optionalList<Item extends z.ZodType>(
  item: Item,
  { description, itemDescription, max }: ListOptions,
) {
  return z
    .preprocess(readList, z.array(item.describe(itemDescription)).max(max).optional())
    .describe(description);
}

/** {@link optionalList} that falls back to `defaults`, and advertises them. */
export function listWithDefault<Item extends z.ZodType>(
  item: Item,
  {
    defaults,
    description,
    itemDescription,
    max,
  }: ListOptions & { defaults: z.util.NoUndefined<z.output<Item>>[] },
) {
  return z
    .preprocess(readList, z.array(item.describe(itemDescription)).max(max).default(defaults))
    .describe(description);
}
