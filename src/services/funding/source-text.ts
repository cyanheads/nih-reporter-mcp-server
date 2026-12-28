/**
 * @fileoverview Single-pass decoding for RePORTER upstream text: XML and numeric character references,
 * Symbol-font private-use code points, Windows-1252 C1 bytes, and control characters. Kept apart from
 * whitespace-only folding so echoed caller inputs are never decoded.
 * @module services/funding/source-text
 */

const XML_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['apos', "'"],
  ['gt', '>'],
  ['lt', '<'],
  ['quot', '"'],
]);

/** Bounded single-pass reference pattern: at most 7 decimal or 6 hex digits, or the five XML names. */
const ENTITY_PATTERN = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|(lt|gt|amp|quot|apos));/g;

/**
 * Adobe Symbol Encoding (`U+F020–U+F0FF`) mapped to Unicode from Unicode Consortium `ADOBE/symbol.txt`
 * (v1.0, 2011-07-12), disambiguated (`F020→U+0020`, `F044→Δ`, `F057→Ω`, `F06D→µ`, `F0A4→⁄`), with
 * Corporate Use Subarea entries omitted except the eight overridden below plus three Wingdings/Word overrides.
 */
const SYMBOL_MAP: ReadonlyMap<number, string> = new Map([
  [0xf020, '\u0020'],
  [0xf021, '\u0021'],
  [0xf022, '\u2200'],
  [0xf023, '\u0023'],
  [0xf024, '\u2203'],
  [0xf025, '\u0025'],
  [0xf026, '\u0026'],
  [0xf027, '\u220b'],
  [0xf028, '\u0028'],
  [0xf029, '\u0029'],
  [0xf02a, '\u2217'],
  [0xf02b, '\u002b'],
  [0xf02c, '\u002c'],
  [0xf02d, '\u2212'],
  [0xf02e, '\u002e'],
  [0xf02f, '\u002f'],
  [0xf030, '\u0030'],
  [0xf031, '\u0031'],
  [0xf032, '\u0032'],
  [0xf033, '\u0033'],
  [0xf034, '\u0034'],
  [0xf035, '\u0035'],
  [0xf036, '\u0036'],
  [0xf037, '\u0037'],
  [0xf038, '\u0038'],
  [0xf039, '\u0039'],
  [0xf03a, '\u003a'],
  [0xf03b, '\u003b'],
  [0xf03c, '\u003c'],
  [0xf03d, '\u003d'],
  [0xf03e, '\u003e'],
  [0xf03f, '\u003f'],
  [0xf040, '\u2245'],
  [0xf041, '\u0391'],
  [0xf042, '\u0392'],
  [0xf043, '\u03a7'],
  [0xf044, '\u0394'],
  [0xf045, '\u0395'],
  [0xf046, '\u03a6'],
  [0xf047, '\u0393'],
  [0xf048, '\u0397'],
  [0xf049, '\u0399'],
  [0xf04a, '\u03d1'],
  [0xf04b, '\u039a'],
  [0xf04c, '\u039b'],
  [0xf04d, '\u039c'],
  [0xf04e, '\u039d'],
  [0xf04f, '\u039f'],
  [0xf050, '\u03a0'],
  [0xf051, '\u0398'],
  [0xf052, '\u03a1'],
  [0xf053, '\u03a3'],
  [0xf054, '\u03a4'],
  [0xf055, '\u03a5'],
  [0xf056, '\u03c2'],
  [0xf057, '\u03a9'],
  [0xf058, '\u039e'],
  [0xf059, '\u03a8'],
  [0xf05a, '\u0396'],
  [0xf05b, '\u005b'],
  [0xf05c, '\u2234'],
  [0xf05d, '\u005d'],
  [0xf05e, '\u22a5'],
  [0xf05f, '\u005f'],
  [0xf061, '\u03b1'],
  [0xf062, '\u03b2'],
  [0xf063, '\u03c7'],
  [0xf064, '\u03b4'],
  [0xf065, '\u03b5'],
  [0xf066, '\u03c6'],
  [0xf067, '\u03b3'],
  [0xf068, '\u03b7'],
  [0xf069, '\u03b9'],
  [0xf06a, '\u03d5'],
  [0xf06b, '\u03ba'],
  [0xf06c, '\u03bb'],
  [0xf06d, '\u00b5'],
  [0xf06e, '\u03bd'],
  [0xf06f, '\u03bf'],
  [0xf070, '\u03c0'],
  [0xf071, '\u03b8'],
  [0xf072, '\u03c1'],
  [0xf073, '\u03c3'],
  [0xf074, '\u03c4'],
  [0xf075, '\u03c5'],
  [0xf076, '\u03d6'],
  [0xf077, '\u03c9'],
  [0xf078, '\u03be'],
  [0xf079, '\u03c8'],
  [0xf07a, '\u03b6'],
  [0xf07b, '\u007b'],
  [0xf07c, '\u007c'],
  [0xf07d, '\u007d'],
  [0xf07e, '\u223c'],
  [0xf0a0, '\u20ac'],
  [0xf0a1, '\u03d2'],
  [0xf0a2, '\u2032'],
  [0xf0a3, '\u2264'],
  [0xf0a4, '\u2044'],
  [0xf0a5, '\u221e'],
  [0xf0a6, '\u0192'],
  [0xf0a7, '\u25aa'],
  [0xf0a8, '\u2666'],
  [0xf0a9, '\u2665'],
  [0xf0aa, '\u2660'],
  [0xf0ab, '\u2194'],
  [0xf0ac, '\u2190'],
  [0xf0ad, '\u2191'],
  [0xf0ae, '\u2192'],
  [0xf0af, '\u2193'],
  [0xf0b0, '\u00b0'],
  [0xf0b1, '\u00b1'],
  [0xf0b2, '\u2033'],
  [0xf0b3, '\u2265'],
  [0xf0b4, '\u00d7'],
  [0xf0b5, '\u221d'],
  [0xf0b6, '\u2202'],
  [0xf0b7, '\u2022'],
  [0xf0b8, '\u00f7'],
  [0xf0b9, '\u2260'],
  [0xf0ba, '\u2261'],
  [0xf0bb, '\u2248'],
  [0xf0bc, '\u2026'],
  [0xf0be, '\u2014'],
  [0xf0bf, '\u21b5'],
  [0xf0c0, '\u2135'],
  [0xf0c1, '\u2111'],
  [0xf0c2, '\u211c'],
  [0xf0c3, '\u2118'],
  [0xf0c4, '\u2297'],
  [0xf0c5, '\u2295'],
  [0xf0c6, '\u2205'],
  [0xf0c7, '\u2229'],
  [0xf0c8, '\u222a'],
  [0xf0c9, '\u2283'],
  [0xf0ca, '\u2287'],
  [0xf0cb, '\u2284'],
  [0xf0cc, '\u2282'],
  [0xf0cd, '\u2286'],
  [0xf0ce, '\u2208'],
  [0xf0cf, '\u2209'],
  [0xf0d0, '\u2220'],
  [0xf0d1, '\u2207'],
  [0xf0d2, '\u00ae'],
  [0xf0d3, '\u00a9'],
  [0xf0d4, '\u2122'],
  [0xf0d5, '\u220f'],
  [0xf0d6, '\u221a'],
  [0xf0d7, '\u22c5'],
  [0xf0d8, '\u27a2'],
  [0xf0d9, '\u2227'],
  [0xf0da, '\u2228'],
  [0xf0db, '\u21d4'],
  [0xf0dc, '\u21d0'],
  [0xf0dd, '\u21d1'],
  [0xf0de, '\u21d2'],
  [0xf0df, '\u21d3'],
  [0xf0e0, '\u2192'],
  [0xf0e1, '\u2329'],
  [0xf0e2, '\u00ae'],
  [0xf0e3, '\u00a9'],
  [0xf0e4, '\u2122'],
  [0xf0e5, '\u2211'],
  [0xf0f1, '\u232a'],
  [0xf0f2, '\u222b'],
  [0xf0f3, '\u2320'],
  [0xf0f5, '\u2321'],
  [0xf0fc, '\u2713'],
]);

/** Windows-1252 printable C1 bytes (`U+0080–U+009F`), excluding `U+0085` (preserved as whitespace) and unassigned slots. */
const WIN1252_C1: ReadonlyMap<number, string> = new Map([
  [0x80, '\u20ac'],
  [0x82, '\u201a'],
  [0x83, '\u0192'],
  [0x84, '\u201e'],
  [0x86, '\u2020'],
  [0x87, '\u2021'],
  [0x88, '\u02c6'],
  [0x89, '\u2030'],
  [0x8a, '\u0160'],
  [0x8b, '\u2039'],
  [0x8c, '\u0152'],
  [0x8e, '\u017d'],
  [0x91, '\u2018'],
  [0x92, '\u2019'],
  [0x93, '\u201c'],
  [0x94, '\u201d'],
  [0x95, '\u2022'],
  [0x96, '\u2013'],
  [0x97, '\u2014'],
  [0x98, '\u02dc'],
  [0x99, '\u2122'],
  [0x9a, '\u0161'],
  [0x9b, '\u203a'],
  [0x9c, '\u0153'],
  [0x9e, '\u017e'],
  [0x9f, '\u0178'],
]);

/** Every control character (`Cc`) and private-use character (`Co`), matched in one linear scan. */
const CONTROL_OR_PUA = /[\p{Cc}\p{Co}]/gu;

function decodeEntity(
  match: string,
  dec: string | undefined,
  hex: string | undefined,
  named: string | undefined,
): string {
  if (named !== undefined) return XML_ENTITIES.get(named) ?? match;
  let codePoint: number;
  if (dec !== undefined) codePoint = Number.parseInt(dec, 10);
  else if (hex !== undefined) codePoint = Number.parseInt(hex, 16);
  else return match;
  if (codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return match;
  return String.fromCodePoint(codePoint);
}

function mapControlOrPua(ch: string): string {
  // Supplementary PUA code points (U+F0000..U+10FFFD) are surrogate pairs in UTF-16.
  if (ch.length > 1) return '\ufffd';
  const code = ch.charCodeAt(0);
  if (
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0b ||
    code === 0x0c ||
    code === 0x0d ||
    code === 0x85
  ) {
    return ch;
  }
  if (code >= 0xf020 && code <= 0xf0ff) return SYMBOL_MAP.get(code) ?? '\ufffd';
  if (code >= 0xe000) return '\ufffd';
  // Some imports retain only the low byte of dashes and quotation marks.
  if ([0x13, 0x14, 0x18, 0x19, 0x1c, 0x1d].includes(code)) {
    return String.fromCodePoint(0x2000 + code);
  }
  return WIN1252_C1.get(code) ?? '\0';
}

/**
 * Decodes RePORTER upstream text in linear time without double-decoding.
 *
 * 1. Single-pass XML and numeric character references (leaves unknown names,
 *    surrogates, and out-of-range numbers intact).
 * 2. Replaces any raw lone surrogate with `U+FFFD`.
 * 3. Maps Symbol-font PUA (`U+F020–U+F0FF`), turns remaining PUA into `U+FFFD`, maps Windows-1252 C1 bytes
 *    (except `U+0085`) and low-byte punctuation. Preserves whitespace and line breaks.
 * 4. Unknown controls mark a gap between letters or digits and disappear elsewhere.
 */
export function decodeSourceText(value: string): string {
  const decoded = value.includes('&') ? value.replace(ENTITY_PATTERN, decodeEntity) : value;
  const text = decoded.toWellFormed().replace(CONTROL_OR_PUA, mapControlOrPua);
  // Resolve a run only after its neighbors have been decoded, including Symbol letters.
  return text.includes('\0')
    ? text.replace(/(?<=[\p{L}\p{N}])\0+(?=[\p{L}\p{N}])/gu, '\ufffd').replaceAll('\0', '')
    : text;
}

/** Collapses runs of whitespace (including `U+0085`) to single spaces and trims ends. Blank and missing are null. */
export function collapseWhitespace(value: string | null | undefined): string | null {
  return value?.replace(/[\s\u{85}]+/gu, ' ').trim() || null;
}
