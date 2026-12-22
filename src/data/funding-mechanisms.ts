/**
 * @fileoverview The funding mechanisms RePORTER filters by.
 * @module data/funding-mechanisms
 */

/** One funding mechanism. */
export interface FundingMechanism {
  /** What the source's filter takes. */
  code: string;
  name: string;
  /** How award rows spell it, or null when no row has been seen. */
  rowText: string | null;
}

export const SOURCE =
  'RePORTER API data-elements document, with the row text taken from RePORTER award rows';
export const AS_OF = '2026-12-22';

export const FUNDING_MECHANISMS: readonly FundingMechanism[] = [
  { code: 'RP', name: 'Non-SBIR/STTR', rowText: 'Non-SBIR/STTR' },
  { code: 'SB', name: 'SBIR/STTR', rowText: 'SBIR/STTR' },
  { code: 'RC', name: 'Research Centers', rowText: 'Research Centers' },
  { code: 'OR', name: 'Other Research-Related', rowText: 'Other Research-Related' },
  { code: 'TR', name: 'Training, Individual', rowText: 'Training, Individual' },
  { code: 'TI', name: 'Training, Institutional', rowText: 'Training, Institutional' },
  { code: 'CO', name: 'Construction Grants', rowText: 'Construction Grants' },
  { code: 'NSRDC', name: 'Non-SBIR/STTR Contracts', rowText: 'R and D Contracts' },
  { code: 'SRDC', name: 'SBIR/STTR Contracts', rowText: null },
  { code: 'IAA', name: 'Interagency Agreements', rowText: null },
  { code: 'IM', name: 'Intramural Research', rowText: 'Intramural Research' },
  { code: 'Other', name: 'Other, Unknown, and Cancer Control (OT, UK, CP)', rowText: 'Other' },
];

export const FUNDING_MECHANISM_BY_CODE: ReadonlyMap<string, FundingMechanism> = new Map(
  FUNDING_MECHANISMS.map((mechanism) => [mechanism.code, mechanism]),
);
