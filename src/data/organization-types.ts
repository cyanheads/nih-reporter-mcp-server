/**
 * @fileoverview Organization types as RePORTER records them.
 * @module data/organization-types
 */

/** What one code stands for. */
export interface OrganizationTypeCode {
  code: string;
  name: string;
}

/** One pair of code and name as awards carry it. A name can appear under several codes. */
export interface OrganizationType {
  /** One of {@link ORGANIZATION_TYPE_CODES}, or null on awards that carry a name alone. */
  code: string | null;
  name: string;
}

export const SOURCE =
  'Organization types on two samples of RePORTER award rows: 21,000 across 22 fiscal years, and 25,000 from FY1985 to FY2026';
export const AS_OF = '2026-12-22';

/** What each code says of an organization, whichever name its awards carry beside it. */
export const ORGANIZATION_TYPE_CODES: readonly OrganizationTypeCode[] = [
  { code: '10', name: 'Higher education' },
  { code: '20', name: 'Research institutes' },
  { code: '30', name: 'Independent hospitals' },
  { code: 'NP', name: 'Other nonprofits' },
  { code: 'FP', name: 'For-profits' },
];

export const ORGANIZATION_TYPE_BY_CODE: ReadonlyMap<string, OrganizationTypeCode> = new Map(
  ORGANIZATION_TYPE_CODES.map((type) => [type.code, type]),
);

export const ORGANIZATION_TYPES: readonly OrganizationType[] = [
  { code: '10', name: 'BIOMED ENGR/COL ENGR/ENGR STA' },
  { code: '10', name: 'COLLEGE OF  SOCIAL AND BEHAVIORAL SCIENCES' },
  { code: '10', name: 'COLLEGE OF AGRICULTURAL, CONSUMER AND ENVIRONMENTAL SCIENCES' },
  { code: '10', name: 'COLLEGE OF ARTS & SCIENCES' },
  { code: '10', name: 'COLLEGE OF ARTS AND SCIENCE' },
  { code: '10', name: 'COLLEGE OF ARTS AND SCIENCES' },
  { code: '10', name: 'COLLEGE OF ARTS AND SCIENCES (WITHIN UNIVERSITY)' },
  { code: '10', name: 'COLLEGE OF EDUCATION' },
  { code: '10', name: 'COLLEGE OF EDUCATION & HUMAN DEVELOPMENT' },
  { code: '10', name: 'COLLEGE OF EDUCATION & HUMAN SCIENCES' },
  { code: '10', name: 'COLLEGE OF EDUCATION AND HUMAN SCIENCES (WITHIN UNIVERSITY)' },
  { code: '10', name: 'COLLEGE OF HUMAN ECOLOGY' },
  { code: '10', name: 'COLLEGE OF LETTERS & SCIENCE' },
  { code: '10', name: 'COLLEGE OF LIBERAL ARTS AND HUMAN SCIENCES' },
  { code: '10', name: 'COLLEGE OF PUBLIC HEALTH' },
  { code: '10', name: 'COLLEGES OF PODIATRIC MEDICINE' },
  { code: '10', name: 'COMPUTER CENTER' },
  { code: '10', name: 'DIVISIONS OF ARTS, HUMANITIES, AND SOCIAL SERVICES' },
  { code: '10', name: 'Domestic Higher Education' },
  { code: '10', name: 'EARTH SCIENCES/RESOURCES' },
  { code: '10', name: 'GRADUATE SCHOOL OF EDUCATION' },
  { code: '10', name: 'GRADUATE SCHOOLS' },
  { code: '10', name: 'HEALTH SCIENCE UNIVERSITY' },
  { code: '10', name: 'HOSPITALS' },
  { code: '10', name: 'HUMAN DEVELOPMENT AND FAMILY STUDIES' },
  { code: '10', name: 'INSTITUTE FOR POLICY RESEARCH' },
  { code: '10', name: 'INSTITUTE OF CHILD & FAMILY DEVELOPMENT (WITHIN UNIVERSITY)' },
  { code: '10', name: 'LIBRARIES' },
  { code: '10', name: 'ORGANIZED RESEARCH UNITS' },
  { code: '10', name: 'OTHER SPECIALIZED SCHOOLS' },
  { code: '10', name: 'OVERALL MEDICAL' },
  { code: '10', name: 'PHYSICAL/OCCUPATIONAL THERAPY' },
  { code: '10', name: 'PRIMATE CENTERS' },
  { code: '10', name: 'PUBLIC HEALTH' },
  { code: '10', name: 'PUBLIC POLICY' },
  { code: '10', name: 'RESEARCH INSTITUTE' },
  { code: '10', name: 'SCH ALLIED HEALTH PROFESSIONS' },
  { code: '10', name: 'SCH OF BUSINESS/PUBLIC ADMIN' },
  { code: '10', name: 'SCH OF HOME ECON/HUMAN ECOLOGY' },
  { code: '10', name: 'SCHOOL OF CULTURE, EDUCATION, & HUMAN DEVELOPMENT' },
  { code: '10', name: 'SCHOOL OF CULTURE, EDUCATION, AND HUMAN DEVELOPMENT' },
  { code: '10', name: 'SCHOOL OF EDUCATION' },
  { code: '10', name: 'SCHOOL OF EDUCATION AND SOCIAL POLICY' },
  { code: '10', name: 'SCHOOL OF MEDICINE' },
  { code: '10', name: 'SCHOOL OF MEDICINE & DENTISTRY' },
  { code: '10', name: 'SCHOOL OF NURSING' },
  { code: '10', name: 'SCHOOL OF PUBLIC AFFAIRS' },
  { code: '10', name: 'SCHOOL OF PUBLIC HEALTH' },
  { code: '10', name: 'SCHOOL OF PUBLIC POLICY' },
  { code: '10', name: 'SCHOOL OF SOCIAL POLICY' },
  { code: '10', name: 'SCHOOL OF SOCIAL SERVICE ADMINISTRATION' },
  { code: '10', name: 'SCHOOL OF SOCIAL WORK' },
  { code: '10', name: 'SCHOOL OF SOCIAL WORK; CENTER FOR RESEARCH ON SELF-SUFFICIENCY (CROSS)' },
  { code: '10', name: 'SCHOOLS OF ARTS AND SCIENCES' },
  { code: '10', name: 'SCHOOLS OF CHIROPRACTIC' },
  { code: '10', name: 'SCHOOLS OF DENTISTRY/ORAL HYGN' },
  { code: '10', name: 'SCHOOLS OF EDUCATION' },
  { code: '10', name: 'SCHOOLS OF LAW OR CRIMINOLOGY' },
  { code: '10', name: 'SCHOOLS OF MEDICINE' },
  { code: '10', name: 'SCHOOLS OF NURSING' },
  { code: '10', name: 'SCHOOLS OF NUTRITION' },
  { code: '10', name: 'SCHOOLS OF OPTOMETRY/OPHT TECH' },
  { code: '10', name: 'SCHOOLS OF OSTEOPATHIC MEDICINE' },
  { code: '10', name: 'SCHOOLS OF OSTEOPATHY' },
  { code: '10', name: 'SCHOOLS OF PHARMACY' },
  { code: '10', name: 'SCHOOLS OF PUBLIC HEALTH' },
  { code: '10', name: 'SCHOOLS OF SOCIAL WELFARE/WORK' },
  { code: '10', name: 'SCHOOLS OF VETERINARY MEDICINE' },
  { code: '10', name: 'SOCIAL WORK' },
  { code: '10', name: 'THE HELLER SCHOOL FOR SOCIAL POLICY AND MANAGEMENT' },
  { code: '10', name: 'UNIVERSITY-WIDE' },
  { code: '20', name: 'Research Institutes' },
  { code: '20', name: 'SCHOOLS OF MEDICINE' },
  { code: '30', name: 'Independent Hospitals' },
  { code: '30', name: 'ORGANIZED RESEARCH UNITS' },
  { code: '30', name: 'OVERALL MEDICAL' },
  { code: 'FP', name: 'Domestic For-Profits' },
  { code: 'NP', name: 'ORGANIZED RESEARCH UNITS' },
  { code: 'NP', name: 'Other Domestic Non-Profits' },
  { code: null, name: 'Independent Hospitals' },
];
