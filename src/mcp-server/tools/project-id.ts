/**
 * @fileoverview Reads the ways a caller can name an award: an application id, a grant number in any of its
 * forms, or a contract number.
 * @module mcp-server/tools/project-id
 */

import { plainPunctuation } from './optional-input.js';

export type ProjectId =
  | { applId: number; kind: 'appl_id' }
  | {
      /** The number every year of the grant shares, such as `R01CA240638`. */
      core: string;
      icCode: string;
      kind: 'grant';
      /** The award-year asked for, or null when the input names no year. Its type digit is there only if it was typed. */
      projectNum: string | null;
      serial: string;
    }
  | { kind: 'other'; projectNum: string };

/** A project's page on the RePORTER site, opened on its own or from a search. It ends in the application id. */
const PROJECT_PAGE =
  /^(?:HTTPS?:\/\/)?REPORTER\.NIH\.GOV\/(?:SEARCH\/[^/]+\/)?PROJECT-DETAILS\/(\d+)(?:[/?#].*)?$/;

/** An address: it names a scheme, or opens with a host and what can follow one. No award number looks like either. */
const WEB_ADDRESS = /:\/\/|^(?:[A-Z0-9-]+\.)+[A-Z]{2,}(?:[/:?#]|$)/;

/** Ids have seven or eight digits today. A longer one overflows the integer the source reads it into. */
const MAX_APPL_ID_DIGITS = 9;

/** Type, activity code, institute code, six digits, then year and suffix. Papers often put hyphens between them. */
const GRANT = /^(\d[CN]?)?-?([A-Z][A-Z0-9]{2})-?([A-Z]{2})-?(\d{6})(?:-(\d{1,2})([A-Z0-9]*))?$/;

/** What opens like a grant number. If the whole of it isn't one, a digit is missing or something was added. */
const GRANT_OPENING = /^(?:\d[CN]?)?-?[A-Z][A-Z0-9]{2}-?[A-Z]{2}-?\d/;

/**
 * Reads one award identifier, ignoring case, spaces, and how its hyphens are set.
 *
 * @returns Null when the input fits no form. A grant number with a digit missing is one of those: the source
 *   matches prefixes, so it would find other grants.
 */
export function parseProjectId(input: string): ProjectId | null {
  const value = plainPunctuation(input)
    .replace(/\s+/g, '')
    .toUpperCase()
    .replace(PROJECT_PAGE, '$1');

  if (/^\d+$/.test(value)) {
    const applId = Number(value);
    return applId > 0 && value.length <= MAX_APPL_ID_DIGITS ? { kind: 'appl_id', applId } : null;
  }

  const grant = GRANT.exec(value);
  if (grant) {
    const [, type = '', activity, ic, serial, year, suffix = ''] = grant;
    const core = `${activity}${ic}${serial}`;
    return {
      kind: 'grant',
      core,
      projectNum: year ? `${type}${core}-${year.padStart(2, '0')}${suffix}` : null,
      icCode: core.slice(3, 5),
      serial: core.slice(5),
    };
  }

  if (GRANT_OPENING.test(value) || WEB_ADDRESS.test(value)) return null;
  return /[A-Z]/.test(value) && /\d/.test(value) ? { kind: 'other', projectNum: value } : null;
}
