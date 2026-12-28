/**
 * @fileoverview Types shared by everything that queries NIH RePORTER.
 * @module services/reporter/types
 */

import type { z } from '@cyanheads/mcp-ts-core';
import type { UpstreamInvestigatorSchema, UpstreamProjectSchema } from './reporter-schemas.js';

/** One award-year as NIH returns it, holding the fields the request asked for. */
export type UpstreamProject = z.infer<typeof UpstreamProjectSchema>;

/** One investigator named on an award-year. */
export type UpstreamInvestigator = z.infer<typeof UpstreamInvestigatorSchema>;

/** Name parts as the source matches them: each finds the stored names that contain it. */
export interface NameCriterion {
  any_name?: string;
  first_name?: string;
  last_name?: string;
  middle_name?: string;
}

/** An inclusive date range. An empty string leaves that end open. */
export interface DateRangeCriterion {
  from_date: string;
  to_date: string;
}

/**
 * Search criteria under the source's own names. The source ignores a name it doesn't know and answers with
 * the unfiltered set, so every criterion this server sends has to be declared here.
 */
export interface ProjectCriteria {
  activity_codes?: string[];
  advanced_text_search?: {
    operator: 'advanced' | 'and' | 'or';
    search_field: string;
    search_text: string;
  };
  agencies?: string[];
  appl_ids?: number[];
  /** The source ignores a range with one bound, so both are always present. */
  award_amount_range?: { max_amount: number; min_amount: number };
  award_notice_date?: DateRangeCriterion;
  award_types?: string[];
  date_added?: DateRangeCriterion;
  dept_types?: string[];
  exclude_subprojects?: boolean;
  fiscal_years?: number[];
  full_study_sections?: { srg_code: string }[];
  funding_mechanism?: string[];
  /** A union with `fiscal_years` rather than a narrowing of it. Never send the two together. */
  include_active_projects?: boolean;
  is_agency_admin?: boolean;
  is_agency_funding?: boolean;
  /** The response field has a different spelling: multiyear_award_flag. */
  multi_year_award_flag?: true;
  opportunity_numbers?: string[];
  org_countries?: string[];
  org_names?: string[];
  /** Whole names in any case, but with their spaces as on file, where some are doubled. */
  org_names_exact_match?: string[];
  org_states?: string[];
  organization_type?: string[];
  pi_names?: NameCriterion[];
  pi_profile_ids?: number[];
  project_end_date?: DateRangeCriterion;
  /**
   * Matches substrings of the project number (or core project number): `CA240638` finds a grant under any
   * activity code, `263201200031I` finds both `HHSN263201200031I-01` and `263201200031I-0-27100001-1`, and a
   * short value can also match unrelated numbers that contain it.
   */
  project_nums?: string[];
  project_start_date?: DateRangeCriterion;
  spending_categories?: { match_all: boolean; values: number[] };
  /** Matches nothing beside a true `exclude_subprojects`. */
  sub_project_only?: boolean;
  use_relevance?: boolean;
}
