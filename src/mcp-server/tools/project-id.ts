/**
 * @fileoverview Reads the ways a caller can name an award: an application id, a grant number in any of its
 * forms, or a contract number. RePORTER writes `5R01CA016042-05A1`, and papers write `NIH RO1 CA-16042-05A1`,
 * `P30 CA16042`, or `CA16042`.
 * @module mcp-server/tools/project-id
 */

import { ACTIVITY_CODES } from '@/data/activity-codes.js';
import { AGENCIES } from '@/data/agencies.js';
import { ICS } from '@/data/ics.js';
import { identifierHyphens, plainPunctuation } from './optional-input.js';

/** What every way of naming a grant gives. */
interface GrantParts {
  icCode: string;
  /**
   * What was corrected or filled in to read the number, as sentences for the caller. Left out when nothing was.
   * A number that lost a digit can be another real grant, so this belongs in every answer, found or not.
   */
  note?: string;
  /**
   * The award-year asked for, or null when the input names no year. It ends like the award's own number: a type
   * digit or an activity code is there only if it was typed.
   */
  projectNum: string | null;
  /** Six digits. */
  serial: string;
  /** The type digit as typed, or null. Even without a year it says that one award of the grant was meant. */
  type: string | null;
}

export interface ContractId {
  /** Base contract number used to query RePORTER and group award-years (e.g. `272201400008C`, `HHSP233201500059I`, `75N93019C00051`, `N01HC95160`). */
  base: string;
  kind: 'contract';
  /** What was corrected or stripped to read the number, as sentences for the caller. Left out when nothing was. */
  note?: string;
  /**
   * Six-digit zero-filled core number for a bare 5-digit `N` contract base (`N01HC95160` → `N01HC095160`).
   * RePORTER filed pre-FY2007 award-years and PubMed article links under this form.
   */
  zeroFilledCore?: string;
}

export type ProjectId =
  | { applId: number; kind: 'appl_id' }
  | (GrantParts & {
      /** The number every year of the grant shares, such as `R01CA240638`. */
      core: string;
      kind: 'grant';
    })
  /** A grant without its activity code. Several can share the number, so look it up with `findGrants`. */
  | (GrantParts & {
      kind: 'short';
      /** Institute code and serial number, such as `CA240638`. */
      number: string;
    })
  | ContractId
  | { kind: 'other'; projectNum: string };

/** A grant, whether or not its number says which one. */
export type GrantId = Extract<ProjectId, GrantParts>;

/** A grant or base contract accepted by the `project_nums` filter. */
export type FilterProjectId = ContractId | GrantId;

/** Who pays for a grant, by any abbreviation of three letters or more. Two letters could be an institute code. */
const FUNDER = [
  'NIH',
  'D?HHS',
  '(?:US)?PHS',
  // The tables have the first as ALLCDC, and the second under the name it took in 2014, NCCIH.
  'CDC',
  'NCCAM',
  ...new Set(
    [...AGENCIES.map(({ code }) => code), ...ICS.map(({ abbreviation }) => abbreviation)].filter(
      (name) => /^[A-Z]{3,}$/.test(name),
    ),
  ),
].join('|');

const WORD = `(?:${FUNDER}|GRANTS?|AWARDS?|CONTRACTS?|NUMBERS?|NOS?)`;

/** What papers put in front of a number. No list of funders comes near this many, and the limit keeps it quick. */
const BEFORE = String.raw`(?:${WORD}|[#:()[\].,;/-]){0,12}`;

/** What papers put after a number: PubMed's ending, as in `/CA/NCI NIH HHS/United States`, brackets, or a funder. */
const AFTER = String.raw`(?:/(?:[A-Z]{2}|IMNIH)/[A-Z]{0,30}(?:VA|${FUNDER})(?:/UNITEDSTATES)?)?(?:[-/]?${WORD}|[()[\].,;]){0,12}`;

const CODE = '[A-Z][A-Z0-9]{2}';

const NOT_CODE = String.raw`(?!${WORD}[-/]?[\dO]{4}|(?:${FUNDER})[-/]?[A-Z]{2}[-/]?[\dO]{4})`;

/**
 * Type, activity code, institute code, and serial number, with a hyphen or a slash between any two. A grant that
 * changed its activity code is cited under both, as in `K99/R00`. `NOT_CODE` keeps `grant 900001` from being read
 * as the code `GRA`, and `NIH` from being one.
 */
const NUMBER = String.raw`^${BEFORE}${NOT_CODE}(?:(?:(?<type>\d[CN]?)[-/]?)?${NOT_CODE}(?:(?<former>${CODE})[-/])?(?<activity>${CODE})[-/]?)?(?<icCode>[A-Z]{2})[-/]?(?<typedSerial>(?=O*\d)[\dO]{4,6})`;

/** A grant number alone, without its spaces. A suffix is `S1` for a supplement, `A1` for a resubmission, or both. */
const GRANT = new RegExp(
  String.raw`${NUMBER}(?:[-/](?<year>\d{1,2})(?<suffix>(?:[AS]\d{1,2}){0,4}))?${AFTER}$`,
);

const GRANT_START = new RegExp(NUMBER);

/**
 * What follows a serial number, with its spaces: the year, a suffix, and words. CDC counts the changes to an award
 * in three digits, as in `-04M001`, and old numbers add the four digits of a subproject, as in `-400012` or
 * `-40S10012`. A suffix may stand apart only as `A1`, `S1`, or `M001`, so that no word is taken for one. A space
 * between two digits of a year, or before those of a suffix, is a slip.
 */
const YEAR_AND_WORDS =
  /^ ?[-/] ?(?<year>\d(?:\d| \d(?!\d))?)(?<suffix>\d{0,4}(?!\d)(?:(?: (?=[AS] ?\d|M\d{3}))?[A-Z] ?\d{1,3}(?:\d{4})?(?!\d)){0,4}(?:(?!NOS?(?![A-Z\d]))[A-Z]{1,2}(?![A-Z\d]))?)(?<words>.*)$/;

/** How words behind a number start. A hyphen, a slash, or a wildcard there would carry on the number. */
const WORDS_START = /^(?:$|[ A-Z()[\],;:.])/;

/** Whose grant it is, as acknowledgments say: `to T.L.`, or `(T.L.)`. */
const WHOSE = new RegExp(
  String.raw`^(?:(?:${WORD}|[ ()[\],;:]){0,12}(?:(?:AWARD|GRANT)ED )?TO(?![A-Z\d])\D*| ?[([](?:[A-Z]\.?[ -]?){2,3}[)\]][ .,;]*)$`,
);

const LISTED_IC = `(?<![A-Z])(?:${ICS.map(({ code }) => code).join('|')})`;

/** A calendar year. Right after an institute code it is a serial number. */
const CALENDAR_YEAR = new RegExp(
  String.raw`(?<!${LISTED_IC}[-/ ]?)(?<!\d)(?:19|20)\d{2}(?!\d)`,
  'g',
);

/**
 * Digits enough for a serial number, also as `900 002`, four of them behind an institute code, or numbers joined
 * by a hyphen.
 */
const SECOND_NUMBER = new RegExp(
  String.raw`(?=O{0,4}\d)[\dO]{5}|(?<!\d)\d{2,3} \d{3}(?!\d)|(?:(?<![A-Z])[A-Z]{2}[-/]?|${LISTED_IC}[-/ ]{1,3})(?=O{0,3}\d)[\dO]{4}|(?:\d[A-Z]?|[^A-Z\d|])[-/]\d`,
);

/** The activity codes of contracts. Older ones are numbered like a grant, with more digits after the hyphen. */
const CONTRACT_CODE = /^N\d{2}$/;

/**
 * What opens like a grant number, from its activity code on. If the whole of it isn't one, a digit is missing or
 * something was added. Two letters and digits alone say nothing: other funders have numbers like `FA9550-13-1-0068`.
 */
const GRANT_OPENING = new RegExp(
  String.raw`^${BEFORE}(?:\d[CN]?[-/]?)?(?:${CODE}[-/])?${CODE}[-/]?[A-Z]{2}[-/]?\d`,
);

/** A contract that opens like a grant number, as in `N01HC95160-27-0-1`. Its serial number is on file as typed. */
const NUMBERED_CONTRACT = /^(N\d{2})[-/]?([A-Z]{2})[-/]?(\d{4,6}(?:-\d+){3})$/;

/**
 * Base contract number Shape 1: 12 digits and a trailing letter, with optional `HHSN` or `HHSP` prefix and
 * optional hyphens between standard segments (`HHSN-272-2014-00008C`, `272201400008C`, `HHSP233201500059I`).
 */
const SHAPE1_CONTRACT = new RegExp(
  String.raw`^${BEFORE}(?:(?<prefix>HHS[NP])-?)?(?<d1>\d{3})-?(?<d2>\d{4})-?(?<d3>\d{5})-?(?<letter>[A-Z])${AFTER}$`,
);

/** Base contract number Shape 2: `75N` + 5 digits + letter + 5 digits (`75N93019C00051`, `75N93020D00005`). */
const SHAPE2_CONTRACT = new RegExp(
  String.raw`^${BEFORE}(?<p1>75N)-?(?<p2>\d{3})-?(?<p3>\d{2})-?(?<letter>[A-Z])-?(?<p4>\d{5})${AFTER}$`,
);

/** Extracts the normalized base contract number from a compacted RePORTER `project_num`, or fails on non-family numbers. */
const BASE_SHAPE1 = /^(?:HHSN)?((?:HHSP)?\d{12}[A-Z])(?:$|[-/])/;
const BASE_SHAPE2 = /^(75N\d{5}[A-Z]\d{5})(?:$|[-/])/;
const BASE_SHAPE3 = /^(N\d{2}[A-Z]{2}\d{5})(?:$|[-/])/;

/** Matches a bare 5-digit `N` contract base (`N01HC95160`). */
const FIVE_DIGIT_N_BASE = /^N\d{2}[A-Z]{2}\d{5}$/;

/** A project's page on the RePORTER site, opened on its own or from a search. It ends in the application id. */
const PROJECT_PAGE = new RegExp(
  String.raw`^${BEFORE}(?:HTTPS?://)?REPORTER\.NIH\.GOV/(?:SEARCH/[^/]+/)?PROJECT-DETAILS/(\d+)(?:[/?#].*|[)\].,;]*)$`,
);

/** An application id. Called a grant, a bare number is as likely a serial number, so no word may stand by it. */
const APPL_ID = /^[([]*(\d+)[)\].,;]*$/;

/** Ids have seven or eight digits today. A longer one overflows the integer the source reads it into. */
const MAX_APPL_ID_DIGITS = 9;

/** An address: it names a scheme, or opens with a host and what can follow one. No award number looks like either. */
const WEB_ADDRESS = /:\/\/|^(?:[A-Z0-9-]+\.)+[A-Z]{2,}(?:[/:?#]|$)/;

const LISTED_CODES: ReadonlySet<string> = new Set(ACTIVITY_CODES.map(({ code }) => code));

/**
 * An activity code with its letters O, I, and L read as digits. Many codes hold those letters (`UL1`, `KL2`), and
 * not every code in use is listed, so one is corrected only when it is unlisted as typed and exactly one listed
 * code comes of it.
 */
function correctCode(typed: string): string {
  if (LISTED_CODES.has(typed)) return typed;
  const readings = (letter = ''): string[] =>
    letter === 'O' ? [letter, '0'] : /[IL]/.test(letter) ? [letter, '1'] : [letter];
  const [first, second, third] = typed;
  const listed = readings(second)
    .flatMap((middle) => readings(third).map((last) => `${first}${middle}${last}`))
    .filter((code) => LISTED_CODES.has(code));
  return listed.length === 1 && listed[0] ? listed[0] : typed;
}

/** What is left of `text` after its first `count` characters, spaces not counted. */
function textAfter(text: string, count: number): string {
  let at = 0;
  for (let left = count; left > 0; at++) if (text[at] !== ' ') left--;
  return text.slice(at);
}

/** Whether words hold another award's number, which would be lost with them. A calendar year isn't one. */
function holdNumber(words: string): boolean {
  return SECOND_NUMBER.test(words.replace(CALENDAR_YEAR, '|'));
}

/**
 * The parts of a grant number with words behind it. After a year any words may stand, since the year ends the
 * number. Without one they have to say whose grant it is.
 */
function partsBeforeWords(text: string, value: string): Record<string, string | undefined> | null {
  const start = GRANT_START.exec(value);
  if (!start?.groups) return null;
  const rest = textAfter(text, start[0].length);
  if (WHOSE.test(rest)) return start.groups;
  const { suffix = '', words = '', year } = YEAR_AND_WORDS.exec(rest)?.groups ?? {};
  if (!year || !WORDS_START.test(words) || holdNumber(words)) return null;
  return { ...start.groups, year: year.replaceAll(' ', ''), suffix: suffix.replaceAll(' ', '') };
}

/**
 * @param text - In capitals, with single spaces.
 * @param value - The same without its spaces.
 */
function readGrant(text: string, value: string): ContractId | GrantId | null {
  const groups = GRANT.exec(value)?.groups ?? partsBeforeWords(text, value);
  if (!groups) return null;
  const { activity, former, icCode = '', suffix = '', type, typedSerial = '', year = '' } = groups;
  const notes: string[] = [];

  const code = activity && correctCode(activity);
  if (former && !(code && LISTED_CODES.has(code) && LISTED_CODES.has(correctCode(former)))) {
    return null;
  }
  // A whole award number can end in its year and a subproject, and an old contract in six digits. After any other
  // number, five digits are a second serial number.
  const isWhole = type !== undefined || CONTRACT_CODE.test(code ?? '');
  if ((isWhole ? /^\d{7}/ : /^\d{5}/).test(`${year}${suffix}`)) return null;
  const isShort = !code || former !== undefined;
  if (!isShort && code !== activity) {
    notes.push(`The activity code ${activity} was read as ${code}.`);
  }

  const digits = typedSerial.replaceAll('O', '0');
  if (digits !== typedSerial) {
    notes.push(`The serial number ${typedSerial} was read as ${digits}.`);
  }
  // Bare 5-digit N contracts (`N01HC95160`) were split by NIH at FY2007 into 5-digit contract rows and
  // pre-FY2007 6-digit zero-filled rows (`N01HC095160`), so they parse as a contract base carrying both forms.
  if (
    !isShort &&
    code &&
    CONTRACT_CODE.test(code) &&
    type === undefined &&
    !year &&
    digits.length === 5
  ) {
    return {
      kind: 'contract',
      base: `${code}${icCode}${digits}`,
      zeroFilledCore: `${code}${icCode}0${digits}`,
      ...(notes.length > 0 && { note: notes.join(' ') }),
    };
  }
  const serial = digits.padStart(6, '0');
  if (serial !== digits) {
    notes.push(
      `The serial number ${digits} was filled to six digits, as ${serial}. If it had lost a digit, the grant meant is another one.`,
    );
  }

  const number = `${isShort ? '' : code}${icCode}${serial}`;
  const parts: GrantParts = {
    icCode,
    serial,
    type: type ?? null,
    projectNum: year
      ? `${isShort ? '' : (type ?? '')}${number}-${year.padStart(2, '0')}${suffix}`
      : null,
    ...(notes.length > 0 && { note: notes.join(' ') }),
  };
  return isShort ? { kind: 'short', number, ...parts } : { kind: 'grant', core: number, ...parts };
}

/** Reads Shape 1 (`(HHSN|HHSP)?\d{12}[A-Z]`) and Shape 2 (`75N\d{5}[A-Z]\d{5}`) base contract numbers. */
function readContract(value: string): ContractId | null {
  const shape1 = SHAPE1_CONTRACT.exec(value)?.groups;
  if (shape1) {
    const { d1 = '', d2 = '', d3 = '', letter = '', prefix } = shape1;
    const digitsAndLetter = `${d1}${d2}${d3}${letter}`;
    if (prefix === 'HHSN') {
      return {
        kind: 'contract',
        base: digitsAndLetter,
        note: `The HHSN prefix was dropped so ${digitsAndLetter} matches both prefixed and unprefixed RePORTER rows.`,
      };
    }
    return {
      kind: 'contract',
      base: `${prefix ?? ''}${digitsAndLetter}`,
    };
  }
  const shape2 = SHAPE2_CONTRACT.exec(value)?.groups;
  if (shape2) {
    const { letter = '', p1 = '', p2 = '', p3 = '', p4 = '' } = shape2;
    return { kind: 'contract', base: `${p1}${p2}${p3}${letter}${p4}` };
  }
  return null;
}

/**
 * Extracts the normalized base contract number from a RePORTER `project_num`, or null when it is not a
 * recognized contract family (or only contains one after `/`, as in `GS-10F-0050L/HHSP233201500115G`).
 * Strips a leading `HHSN` on Shape 1 so prefixed and unprefixed rows of the same contract share one base.
 */
export function contractBaseOf(projectNum: string | null | undefined): string | null {
  if (!projectNum) return null;
  const compacted = projectNum.replace(/\s+/g, '').toUpperCase();
  return (
    BASE_SHAPE1.exec(compacted)?.[1] ??
    BASE_SHAPE2.exec(compacted)?.[1] ??
    BASE_SHAPE3.exec(compacted)?.[1] ??
    null
  );
}

/** Returns the 6-digit zero-filled core (`N01HC095160`) for a 5-digit `N` contract base (`N01HC95160`), or null. */
export function zeroFilledContractCore(base: string): string | null {
  return FIVE_DIGIT_N_BASE.test(base) ? `${base.slice(0, 5)}0${base.slice(5)}` : null;
}

/**
 * Reads one award identifier, ignoring case, spaces, and how its hyphens are set. The words papers put around a
 * number are dropped when the rest is a grant or base contract number, and so are any that follow a grant's year.
 *
 * @returns Null when the input fits no form. A grant number with too many digits, or fewer than four, is one of
 *   those: the source matches substrings, so it would find other grants. So is one with a second number behind it,
 *   which would be lost.
 */
export function parseProjectId(input: string): ProjectId | null {
  const text = identifierHyphens(plainPunctuation(input)).toUpperCase().replace(/\s+/g, ' ').trim();
  const value = text.replaceAll(' ', '');

  const digits = (APPL_ID.exec(value) ?? PROJECT_PAGE.exec(value))?.[1];
  if (digits) {
    const applId = Number(digits);
    return applId > 0 && digits.length <= MAX_APPL_ID_DIGITS ? { kind: 'appl_id', applId } : null;
  }

  const grantOrNContract = readGrant(text, value);
  if (grantOrNContract) return grantOrNContract;

  const contract = readContract(value);
  if (contract) return contract;

  const [, code, icCode, rest] = NUMBERED_CONTRACT.exec(value) ?? [];
  if (code) return { kind: 'other', projectNum: `${code}${icCode}${rest}` };

  if (GRANT_OPENING.test(value) || WEB_ADDRESS.test(value)) return null;
  // Older contracts have no letter, as in 233-03-0034-10.
  return /\d/.test(value) ? { kind: 'other', projectNum: value } : null;
}
