/**
 * @fileoverview Optional inputs that read a blank as unset, and lists that also accept what clients make of
 * them. The framework repairs such slips itself, but not on a field that goes through a preprocess.
 * @module mcp-server/tools/optional-input
 */

import { z } from '@cyanheads/mcp-ts-core';

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && !value.trim());
}

/** Text with typeset quotes and hyphens as typed ones, which are all the source accepts. */
export function plainPunctuation(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2013\u2212]/g, '-');
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The digits a caller sent as a number where text belongs. Past the safe range they are no longer known. */
function digitsAsText(value: unknown): unknown {
  return Number.isSafeInteger(value) ? String(value) : value;
}

/** One list entry, trimmed, in plain punctuation, and respelled only when that is what makes the item schema accept it. */
function readEntry(entry: unknown, item: z.ZodType): unknown {
  const value = typeof entry === 'string' ? plainPunctuation(entry.trim()) : entry;
  if (item.safeParse(value).success) return value;
  const respelled = typeof value === 'string' ? parseJson(value) : digitsAsText(value);
  return item.safeParse(respelled).success ? respelled : value;
}

/** A list from a list, a lone entry, or either one as JSON text. Undefined when nothing but blanks is left. */
function readList(value: unknown, item: z.ZodType): unknown {
  const isJson = typeof value === 'string' && /^\s*[[{]/.test(value);
  const list = isJson ? parseJson(value) : value;
  const entries = (Array.isArray(list) ? list : [list])
    .filter((entry) => !isBlank(entry))
    .map((entry) => readEntry(entry, item));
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
  return z
    .preprocess((value) => {
      const text = digitsAsText(value);
      if (isBlank(text)) return;
      return typeof text === 'string' ? plainPunctuation(text.trim()) : text;
    }, z.string().optional())
    .describe(description);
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
    .preprocess(
      (value) => readList(value, item),
      z.array(item.describe(itemDescription)).max(max).optional(),
    )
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
    .preprocess(
      (value) => readList(value, item),
      z.array(item.describe(itemDescription)).max(max).default(defaults),
    )
    .describe(description);
}
