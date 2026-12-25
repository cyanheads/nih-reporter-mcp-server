/**
 * @fileoverview Finds the one person a name means, and reads and totals the awards that name a person.
 * @module services/investigators/portfolio
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';
import {
  type InvestigatorName,
  parseInvestigatorName,
} from '@/mcp-server/tools/investigator-name.js';
import { hasFilterText } from '@/mcp-server/tools/opportunity-numbers.js';
import { expandOrgNames } from '@/mcp-server/tools/organization-names.js';
import { parseProjectId } from '@/mcp-server/tools/project-id.js';
import {
  aggregateAwards,
  type Dimension,
  type FundingGroup,
  type FundingTotals,
} from '@/services/funding/aggregate-awards.js';
import {
  AWARD_ROW_FIELDS,
  type AwardRow,
  includeFields,
  latestFirst,
  personName,
  toAwardRow,
} from '@/services/funding/award-row.js';
import type { CallBudget } from '@/services/reporter/call-budget.js';
import { readAllLinks } from '@/services/reporter/read-all-links.js';
import { getReporterService, MAX_PAGE_ROWS } from '@/services/reporter/reporter-service.js';
import type {
  ProjectCriteria,
  UpstreamInvestigator,
  UpstreamProject,
} from '@/services/reporter/types.js';
import {
  type Candidate,
  describeInvestigator,
  type InvestigatorProfile,
  tallyCandidates,
} from './candidates.js';

/** Pages read for a name, and again for the person's awards. */
const MAX_PAGES = 5;

/** The most award-years read for a name, and again for the person's awards. */
export const MAX_ROWS = MAX_PAGES * MAX_PAGE_ROWS;

/** Two pages of links. A person with more leads a center or a training grant, where the total says enough. */
export const MAX_LINKS = 2 * MAX_PAGE_ROWS;

const NAME_FIELDS = includeFields(['is_active', 'organization', 'principal_investigators']);

const PORTFOLIO_FIELDS = [...AWARD_ROW_FIELDS, ...includeFields(['principal_investigators'])];

export interface NameQuery {
  fiscalYears: number[] | undefined;
  name: string;
  orgName: string | undefined;
}

export interface NameSearch {
  candidates: Candidate[];
  complete: boolean;
  /** How the name was read. */
  name: InvestigatorName;
  /** The one person the name means, or the only one it fits without a doubt. Always the first candidate. */
  only: Candidate | undefined;
  query: NameQuery;
  rowsMatched: number;
  rowsRead: number;
  /** What told `only` from the others who fit as well. Empty when nobody did. */
  settledBy: readonly ('initials' | 'suffix')[];
  unidentifiedRows: number;
}

/** One project. Its title, code, institute, and role are from its latest award-year. */
export interface PortfolioProject {
  activity_code: string | null;
  administering_ic: string | null;
  award_years: number;
  first_fiscal_year: number;
  is_active: boolean;
  last_fiscal_year: number;
  project_key: string;
  role: 'contact' | 'multi_pi';
  title: string | null;
  total_award_amount: number | null;
}

export interface CoInvestigator {
  name: string | null;
  profile_id: number | null;
  /** Distinct projects that name both people. */
  projects: number;
}

export interface PublicationLinks {
  complete: boolean;
  /** Null unless every link was read. */
  distinct_pmids: number | null;
  total_links: number;
}

export interface PortfolioTotals extends FundingTotals {
  contact_pi_amount: number | null;
  other_role_amount: number | null;
}

/** What a person's awards add up to. */
export interface PortfolioFigures {
  by_administering_ic: FundingGroup[];
  by_fiscal_year: FundingGroup[];
  co_investigators: CoInvestigator[];
  /** The latest first. */
  projects: PortfolioProject[];
  /** Null when there is no grant. */
  publication_links: PublicationLinks | null;
  /** Subproject award-years that name the person, which are in no figure here. */
  subproject_award_years: number;
  /** Null when only subprojects name the person. */
  totals: PortfolioTotals | null;
}

export interface Portfolio {
  /** Null when more than {@link MAX_ROWS} award-years name the person, so that not all of them were read. */
  figures: PortfolioFigures | null;
  investigator: Pick<
    InvestigatorProfile,
    'name' | 'organizations' | 'organizations_as_contact' | 'profile_id'
  >;
  rowsMatched: number;
}

/** An award-year that names the person. */
interface NamedAward {
  award: AwardRow;
  isContact: boolean;
  row: UpstreamProject;
}

/** Reads up to {@link MAX_ROWS} award-years, subprojects included, newest application first. */
async function readAwards(criteria: ProjectCriteria, fields: readonly string[], call: CallBudget) {
  const { complete, rows, stoppedBy, total } = await getReporterService().readAllProjects(
    {
      criteria: { ...criteria, exclude_subprojects: false },
      fields,
      order: 'desc',
      maxPages: MAX_PAGES,
    },
    call,
  );
  if (stoppedBy) throw stoppedBy;
  return { complete, rows, total };
}

/**
 * Picks one of several candidates who fit a name equally well: the one with the typed suffix on file, or the one
 * with both initials there, when the others fit only for want of a middle name.
 */
function settle(
  candidates: readonly Candidate[],
  rows: readonly UpstreamProject[],
  { hasSuffix, initialsFit }: InvestigatorName,
): Pick<NameSearch, 'only' | 'settledBy'> {
  // A suffix or a middle name is on some of a person's rows and not on others.
  const people = rows.flatMap((row) => row.principal_investigators ?? []);
  const those = (test: (person: UpstreamInvestigator) => boolean) => {
    const ids = new Set(people.filter(test).map(({ profile_id }) => profile_id));
    return candidates.filter(({ profile_id }) => ids.has(profile_id));
  };
  const withBoth = those((person) => initialsFit(person) === 'both');
  const withLetters = those((person) => initialsFit(person) === 'name');

  const suffixed = those(hasSuffix);
  // Both initials without the suffix are as good as the suffix without them.
  const isBySuffix =
    suffixed.length > 0 &&
    (withBoth.length === 0 || suffixed.some((candidate) => withBoth.includes(candidate)));
  const left = isBySuffix ? suffixed : candidates;
  if (left.length === 1) return { only: left[0], settledBy: ['suffix'] };

  const [first, ...rest] = left.filter(
    (candidate) => withBoth.includes(candidate) || withLetters.includes(candidate),
  );
  return first && rest.length === 0 && withBoth.includes(first)
    ? {
        only: first,
        settledBy: left.length < candidates.length ? ['initials', 'suffix'] : ['initials'],
      }
    : { only: undefined, settledBy: [] };
}

/**
 * Finds the people a name can mean, and the one it does mean when nobody else fits as well.
 *
 * @throws {McpError} `invalid_name`, `invalid_filter`, or whatever the service throws for a page.
 */
export async function searchName(query: NameQuery, call: CallBudget): Promise<NameSearch> {
  const { fiscalYears, orgName } = query;
  const name = parseInvestigatorName(query.name);
  if (orgName !== undefined && !hasFilterText(orgName)) {
    throw validationError(
      `org_name "${orgName}" holds no letter or digit, so it cannot narrow the search to an organization.`,
      { reason: 'invalid_filter', input: 'org_name', rejected: [orgName] },
    );
  }
  const { complete, rows, total } = await readAwards(
    {
      pi_names: name.criteria,
      ...(orgName && { org_names: expandOrgNames([orgName]) }),
      ...(fiscalYears && { fiscal_years: fiscalYears }),
    },
    NAME_FIELDS,
    call,
  );
  const { candidates, unidentifiedRows } = tallyCandidates(rows, name);
  const exact = candidates.filter(({ name_match }) => name_match === 'exact');
  const likeliest = exact.length > 0 ? exact : candidates;
  const best =
    likeliest.length > 1 ? settle(likeliest, rows, name) : { only: likeliest[0], settledBy: [] };
  // Among unread rows there can be a namesake, however good this match looks.
  const { only, settledBy } = complete ? best : { only: undefined, settledBy: [] };
  return {
    candidates: only ? [only, ...candidates.filter((held) => held !== only)] : candidates,
    complete,
    name,
    only,
    query,
    rowsMatched: total,
    rowsRead: rows.length,
    settledBy,
    unidentifiedRows,
  };
}

function aggregate(held: readonly NamedAward[], dimensions: readonly Dimension[] = []) {
  return aggregateAwards(
    held.map(({ award }) => award),
    dimensions,
  );
}

/** `held` is one project's award-years, the one to describe it by first. */
function toProject(key: string, held: readonly NamedAward[]): PortfolioProject {
  const { totals } = aggregate(held);
  const years = held.map(({ award }) => award.fiscal_year);
  const latest = held[0];
  return {
    project_key: key,
    title: latest?.award.title ?? null,
    activity_code: latest?.award.activity_code ?? null,
    administering_ic: latest?.award.administering_ic ?? null,
    role: latest?.isContact ? 'contact' : 'multi_pi',
    first_fiscal_year: Math.min(...years),
    last_fiscal_year: Math.max(...years),
    award_years: totals.award_years,
    total_award_amount: totals.total_award_amount,
    is_active: totals.active_award_years > 0,
  };
}

function latestProjectFirst(a: PortfolioProject, b: PortfolioProject): number {
  return (
    b.last_fiscal_year - a.last_fiscal_year ||
    // A missing amount sorts below a published $0.
    (b.total_award_amount ?? -1) - (a.total_award_amount ?? -1) ||
    (a.project_key < b.project_key ? -1 : 1)
  );
}

/** Everyone else on the awards, whoever shares the most projects first, and among equals the most recent. */
function coInvestigatorsOf(profileId: number, awards: readonly NamedAward[]): CoInvestigator[] {
  const others = awards.flatMap(({ award, row }) =>
    (row.principal_investigators ?? [])
      .filter((person) => person.profile_id !== profileId)
      .map((person) => ({
        name: personName(person),
        profileId: person.profile_id ?? null,
        project: award.project_key,
      })),
  );
  const byPerson = Map.groupBy(others, ({ name, profileId: id }) => id ?? name);
  return [...byPerson]
    .flatMap(([person, seen]) =>
      person === null
        ? []
        : {
            profile_id: typeof person === 'number' ? person : null,
            name: seen.map(({ name }) => name).find(Boolean) ?? null,
            projects: new Set(seen.map(({ project }) => project)).size,
          },
    )
    .sort((a, b) => b.projects - a.projects);
}

/** Counts the articles linked to the grants among `awards`. Null when there is no grant. */
async function countLinks(
  awards: readonly NamedAward[],
  call: CallBudget,
): Promise<PublicationLinks | null> {
  const cores = new Set(
    awards.flatMap(({ award }) => {
      const id = parseProjectId(award.project_key);
      if (id?.kind === 'grant') return id.core;
      if (id?.kind === 'contract' && id.zeroFilledCore) return id.zeroFilledCore;
      return [];
    }),
  );
  if (cores.size === 0) return null;
  const { complete, links, total } = await readAllLinks(
    { core_project_nums: [...cores] },
    MAX_LINKS,
    call,
  );
  return {
    total_links: total,
    distinct_pmids: complete ? new Set(links.map(({ pmid }) => pmid)).size : null,
    complete,
  };
}

/** Reads and totals the awards of one person. Null when RePORTER names them on none. */
export async function readPortfolio(
  profileId: number,
  call: CallBudget,
): Promise<Portfolio | null> {
  const { complete, rows, total } = await readAwards(
    { pi_profile_ids: [profileId] },
    PORTFOLIO_FIELDS,
    call,
  );
  const profile = describeInvestigator(profileId, rows);
  if (profile === null) return null;
  const { name, organizations, organizations_as_contact, profile_id } = profile;
  const investigator = { profile_id, name, organizations, organizations_as_contact };
  if (!complete) return { investigator, rowsMatched: total, figures: null };

  const named = rows.toSorted(latestFirst).map((row): NamedAward => {
    const people = row.principal_investigators ?? [];
    return {
      award: toAwardRow(row),
      isContact: people.some((p) => p.profile_id === profileId && p.is_contact_pi === true),
      row,
    };
  });
  // The parent award's amount covers its subprojects, whether or not the parent names this person.
  const awards = named.filter(({ award }) => award.subproject_id === null);

  const { breakdowns, totals } = aggregate(awards, ['administering_ic', 'fiscal_year']);
  const groupsBy = (dimension: Dimension) =>
    breakdowns.filter((held) => held.dimension === dimension).flatMap(({ groups }) => groups);
  const amountOf = (held: readonly NamedAward[]) => aggregate(held).totals.total_award_amount;
  return {
    investigator,
    rowsMatched: total,
    figures: {
      totals:
        awards.length === 0
          ? null
          : {
              ...totals,
              contact_pi_amount: amountOf(awards.filter(({ isContact }) => isContact)),
              other_role_amount: amountOf(awards.filter(({ isContact }) => !isContact)),
            },
      projects: [...Map.groupBy(awards, ({ award }) => award.project_key)]
        .map(([key, held]) => toProject(key, held))
        .sort(latestProjectFirst),
      by_administering_ic: groupsBy('administering_ic'),
      by_fiscal_year: groupsBy('fiscal_year'),
      co_investigators: coInvestigatorsOf(profileId, awards),
      subproject_award_years: named.length - awards.length,
      publication_links: await countLinks(awards, call),
    },
  };
}
