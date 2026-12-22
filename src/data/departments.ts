/**
 * @fileoverview Medical-school department types as RePORTER records them.
 * @module data/departments
 */

/** One department type. `NONE` is a value RePORTER uses, not a missing one. */
export interface Department {
  name: string;
}

export const SOURCE = 'Department types on 21,000 RePORTER award rows across 22 fiscal years';
export const AS_OF = '2026-12-22';

export const DEPARTMENTS: readonly Department[] = [
  { name: 'ADMINISTRATION' },
  { name: 'ANATOMY/CELL BIOLOGY' },
  { name: 'ANESTHESIOLOGY' },
  { name: 'BIOCHEMISTRY' },
  { name: 'BIOLOGY' },
  { name: 'BIOMEDICAL ENGINEERING' },
  { name: 'BIOPHYSICS' },
  { name: 'BIOSTATISTICS & OTHER MATH SCI' },
  { name: 'CHEMISTRY' },
  { name: 'DENTISTRY' },
  { name: 'DERMATOLOGY' },
  { name: 'EMERGENCY MEDICINE' },
  { name: 'ENGINEERING (ALL TYPES)' },
  { name: 'FAMILY MEDICINE' },
  { name: 'GENETICS' },
  { name: 'INTERNAL MEDICINE/MEDICINE' },
  { name: 'MICROBIOLOGY/IMMUN/VIROLOGY' },
  { name: 'MISCELLANEOUS' },
  { name: 'NEUROLOGY' },
  { name: 'NEUROSCIENCES' },
  { name: 'NEUROSURGERY' },
  { name: 'NO CODE ASSIGNED' },
  { name: 'NONE' },
  { name: 'NUTRITION' },
  { name: 'OBSTETRICS & GYNECOLOGY' },
  { name: 'OPHTHALMOLOGY' },
  { name: 'ORTHOPEDICS' },
  { name: 'OTHER BASIC SCIENCES' },
  { name: 'OTHER CLINICAL SCIENCES' },
  { name: 'OTHER HEALTH PROFESSIONS' },
  { name: 'OTOLARYNGOLOGY' },
  { name: 'PATHOLOGY' },
  { name: 'PEDIATRICS' },
  { name: 'PHARMACOLOGY' },
  { name: 'PHYSICAL MEDICINE & REHAB' },
  { name: 'PHYSICS' },
  { name: 'PHYSIOLOGY' },
  { name: 'PSYCHIATRY' },
  { name: 'PSYCHOLOGY' },
  { name: 'PUBLIC HEALTH & PREV MEDICINE' },
  { name: 'RADIATION-DIAGNOSTIC/ONCOLOGY' },
  { name: 'SOCIAL SCIENCES' },
  { name: 'SURGERY' },
  { name: 'UROLOGY' },
  { name: 'VETERINARY SCIENCES' },
  { name: 'ZOOLOGY' },
];

export const DEPARTMENT_BY_NAME: ReadonlyMap<string, Department> = new Map(
  DEPARTMENTS.map((department) => [department.name, department]),
);
