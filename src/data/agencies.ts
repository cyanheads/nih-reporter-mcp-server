/**
 * @fileoverview The parent agencies whose awards RePORTER publishes.
 * @module data/agencies
 */

/** One agency the `agencies` filter accepts. */
export interface Agency {
  /** Whether award rows carry dollar amounts. */
  amounts: string;
  code: string;
  name: string;
}

export const SOURCE =
  'Agency codes on 21,000 RePORTER award rows across 22 fiscal years, with cost coverage from the RePORTER API data-elements document';
export const AS_OF = '2026-12-22';

export const AGENCIES: readonly Agency[] = [
  {
    code: 'NIH',
    name: 'National Institutes of Health',
    amounts: 'Rows carry amounts, apart from some of the early years.',
  },
  {
    code: 'ALLCDC',
    name: 'Centers for Disease Control and Prevention',
    amounts: 'Rows carry amounts.',
  },
  {
    code: 'AHRQ',
    name: 'Agency for Healthcare Research and Quality',
    amounts: 'Sampled rows carry amounts, though NIH does not document them.',
  },
  { code: 'FDA', name: 'Food and Drug Administration', amounts: 'Rows carry amounts.' },
  {
    code: 'ACF',
    name: 'Administration for Children and Families',
    amounts: 'Rows carry amounts.',
  },
  {
    code: 'HRSA',
    name: 'Health Resources and Services Administration',
    amounts: 'Rows never carry an amount.',
  },
  {
    code: 'SAMHSA',
    name: 'Substance Abuse and Mental Health Services Administration',
    amounts: 'Rows never carry an amount.',
  },
  { code: 'VA', name: 'Department of Veterans Affairs', amounts: 'Rows never carry an amount.' },
];

export const AGENCY_BY_CODE: ReadonlyMap<string, Agency> = new Map(
  AGENCIES.map((agency) => [agency.code, agency]),
);
