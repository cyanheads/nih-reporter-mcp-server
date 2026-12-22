/**
 * @fileoverview NIH application types, the leading digit of a full award number.
 * @module data/award-types
 */

/** One award type. */
export interface AwardType {
  code: string;
  name: string;
}

export const SOURCE = 'RePORTER API data-elements document';
export const AS_OF = '2026-12-22';

export const AWARD_TYPES: readonly AwardType[] = [
  { code: '1', name: 'New' },
  { code: '2', name: 'Competing continuation' },
  { code: '3', name: 'Supplement' },
  { code: '4', name: 'Extension, competing or noncompeting (covers 4C and 4N)' },
  { code: '4C', name: 'Extension, competing' },
  { code: '4N', name: 'Extension, noncompeting' },
  { code: '5', name: 'Noncompeting continuation' },
  { code: '6', name: 'Change of organization status' },
  { code: '7', name: 'Change of grantee institution' },
  { code: '8', name: 'Change of institute' },
  { code: '9', name: 'Change of institute on a competing continuation' },
];

export const AWARD_TYPE_BY_CODE: ReadonlyMap<string, AwardType> = new Map(
  AWARD_TYPES.map((type) => [type.code, type]),
);
