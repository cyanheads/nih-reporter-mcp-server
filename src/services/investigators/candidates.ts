/**
 * @fileoverview Tells people apart on award-years. A name is not a person: everything here is keyed by NIH's
 * profile id, and two ids are never merged.
 * @module services/investigators/candidates
 */

import type { InvestigatorName, NameMatch } from '@/mcp-server/tools/investigator-name.js';
import { cleanText, latestFirst, personName } from '@/services/funding/award-row.js';
import type { UpstreamInvestigator, UpstreamProject } from '@/services/reporter/types.js';

/** An organization and the fiscal years it was seen in. */
export interface OrganizationYears {
  first_fiscal_year: number;
  last_fiscal_year: number;
  name: string;
}

/** What the award-years naming one person say about them. */
export interface InvestigatorProfile {
  award_years: number;
  first_fiscal_year: number;
  has_active_award: boolean;
  last_fiscal_year: number;
  name: string | null;
  /** The latest first. */
  organizations: OrganizationYears[];
  /** False when the person is the contact on none of the rows, so the organizations are other people's. */
  organizations_as_contact: boolean;
  profile_id: number;
}

export interface Candidate extends InvestigatorProfile {
  name_match: NameMatch;
}

/** One person on one award-year. */
interface Appearance {
  person: UpstreamInvestigator;
  row: UpstreamProject;
}

/** Groups by NIH's organization id, since one organization's name changes over the years. The latest name stands. */
function organizationsOf(rows: readonly UpstreamProject[]): OrganizationYears[] {
  const byOrganization = Map.groupBy(
    rows,
    ({ organization }) =>
      cleanText(organization?.org_ipf_code) ?? cleanText(organization?.org_name),
  );
  return [...byOrganization.values()].flatMap((held) => {
    const name = held.map(({ organization }) => cleanText(organization?.org_name)).find(Boolean);
    const years = held.map((row) => row.fiscal_year);
    return name
      ? { name, first_fiscal_year: Math.min(...years), last_fiscal_year: Math.max(...years) }
      : [];
  });
}

function profileOf(profileId: number, appearances: readonly Appearance[]): InvestigatorProfile {
  const seen = appearances.toSorted((a, b) => latestFirst(a.row, b.row));
  // An award's organization is where its contact investigator works.
  const asContact = seen.filter(({ person }) => person.is_contact_pi === true);
  const placed = asContact.length > 0 ? asContact : seen;
  const years = seen.map(({ row }) => row.fiscal_year);
  return {
    profile_id: profileId,
    name: seen.map(({ person }) => personName(person)).find(Boolean) ?? null,
    organizations: organizationsOf(placed.map(({ row }) => row)),
    organizations_as_contact: asContact.length > 0,
    first_fiscal_year: Math.min(...years),
    last_fiscal_year: Math.max(...years),
    // Counted by row: one that listed a person twice would still be one award.
    award_years: new Set(seen.map(({ row }) => row.appl_id)).size,
    has_active_award: seen.some(({ row }) => row.is_active === true),
  };
}

function appearancesIn(rows: readonly UpstreamProject[]): Appearance[] {
  return rows.flatMap((row) =>
    (row.principal_investigators ?? []).map((person) => ({ person, row })),
  );
}

/** Describes one person from award-years that name them. Null when none does. */
export function describeInvestigator(
  profileId: number,
  rows: readonly UpstreamProject[],
): InvestigatorProfile | null {
  const appearances = appearancesIn(rows).filter(({ person }) => person.profile_id === profileId);
  return appearances.length > 0 ? profileOf(profileId, appearances) : null;
}

/** Exact names first, then whoever was funded last, then whoever was funded most. */
function likeliestFirst(a: Candidate, b: Candidate): number {
  return (
    Number(b.name_match === 'exact') - Number(a.name_match === 'exact') ||
    b.last_fiscal_year - a.last_fiscal_year ||
    b.award_years - a.award_years ||
    a.profile_id - b.profile_id
  );
}

/**
 * Lists the people a name can mean. A row found by a name can also name others, who are passed over.
 *
 * @returns `unidentifiedRows` counts the rows where someone fits the name but has no profile id, so that
 *   nothing says which person it is. They are in no candidate.
 */
export function tallyCandidates(
  rows: readonly UpstreamProject[],
  { match }: Pick<InvestigatorName, 'match'>,
): { candidates: Candidate[]; unidentifiedRows: number } {
  const fitting = appearancesIn(rows).flatMap((appearance) => {
    const nameMatch = match(appearance.person);
    return nameMatch === null ? [] : { ...appearance, nameMatch };
  });
  const byProfile = Map.groupBy(fitting, ({ person }) => person.profile_id ?? null);
  const candidates = [...byProfile].flatMap(([profileId, seen]) =>
    profileId === null
      ? []
      : {
          ...profileOf(profileId, seen),
          // A middle name is on some of a person's rows and not on others.
          name_match: seen.some(({ nameMatch }) => nameMatch === 'exact')
            ? ('exact' as const)
            : ('partial' as const),
        },
  );
  return {
    candidates: candidates.sort(likeliestFirst),
    unidentifiedRows: new Set(byProfile.get(null)?.map(({ row }) => row.appl_id)).size,
  };
}
