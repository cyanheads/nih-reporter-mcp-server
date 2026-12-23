/**
 * @fileoverview Shapes of NIH RePORTER responses. A field is present only when a request asked for it, and
 * null when NIH holds no value, so everything but the row's identity is optional and nullable.
 * @module services/reporter/reporter-schemas
 */

import { z } from '@cyanheads/mcp-ts-core';

const text = z.string().nullish();
const number = z.number().nullish();

const PersonNameSchema = z.object({ first_name: text, middle_name: text, last_name: text });

export const UpstreamInvestigatorSchema = PersonNameSchema.extend({
  is_contact_pi: z.boolean().nullish(),
  profile_id: number,
});

export const UpstreamProjectSchema = z.object({
  abstract_text: text,
  activity_code: text,
  agency_code: text,
  agency_ic_admin: z.object({ abbreviation: text, code: text, name: text }).nullish(),
  agency_ic_fundings: z
    .array(z.object({ abbreviation: text, code: text, fy: number, name: text, total_cost: number }))
    .nullish(),
  appl_id: z.number().int(),
  award_amount: number,
  award_notice_date: text,
  award_type: text,
  budget_end: text,
  budget_start: text,
  cfda_code: text,
  cong_dist: text,
  core_project_num: text,
  date_added: text,
  direct_cost_amt: number,
  fiscal_year: z.number().int(),
  full_study_section: z.object({ name: text, srg_code: text }).nullish(),
  funding_mechanism: text,
  indirect_cost_amt: number,
  is_active: z.boolean().nullish(),
  /** `Y` or `N`. */
  multiyear_award_flag: text,
  opportunity_number: text,
  organization: z
    .object({
      dept_type: text,
      org_city: text,
      org_country: text,
      org_ipf_code: text,
      org_name: text,
      org_state: text,
      primary_uei: text,
    })
    .nullish(),
  organization_type: z.object({ code: text, name: text }).nullish(),
  phr_text: text,
  pref_terms: text,
  principal_investigators: z.array(UpstreamInvestigatorSchema).nullish(),
  program_officers: z.array(PersonNameSchema).nullish(),
  project_detail_url: text,
  project_end_date: text,
  project_num: text,
  project_start_date: text,
  project_title: text,
  spending_categories: z.array(z.number()).nullish(),
  spending_categories_desc: text,
  subproject_id: text,
});

export const ProjectResponseSchema = z.object({
  meta: z.object({
    properties: z.object({ URL: text }).nullish(),
    total: z.number().int().nonnegative(),
  }),
  results: z.array(UpstreamProjectSchema).nullable(),
});

export const PublicationResponseSchema = z.object({
  meta: z.object({ total: z.number().int().nonnegative() }),
  results: z
    .array(
      z.object({
        applid: z.number().int(),
        coreproject: z.string(),
        pmid: z.number().int(),
      }),
    )
    .nullable(),
});
