/**
 * @fileoverview The fake NIH answering by criteria: each search gets the rows that meet every criterion it
 * sends, by the source's own matching rules. The source ignores a criterion it doesn't know and answers with
 * everything, which would hide a misspelled one, so here that fails the test.
 * @module tests/helpers/nih-source
 */

import type { SourceProject, SourcePublication } from '../fixtures/source-rows.js';
import { type FakeNih, type NihRequest, pageOf } from './fake-nih.js';

interface NameParts {
  any_name?: string;
  first_name?: string;
  last_name?: string;
  middle_name?: string;
}

type Rule<Row> = (row: Row, value: never) => boolean;

/** Names and organizations are compared without case, accents, or repeated spaces. */
function plain(text: string | null | undefined): string {
  return (text ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').toUpperCase();
}

function isNamed(row: SourceProject, wanted: NameParts): boolean {
  return (row.principal_investigators ?? []).some((person) => {
    const parts = [person.first_name, person.middle_name, person.last_name].map(plain).join(' ');
    if (wanted.any_name) {
      return plain(wanted.any_name)
        .split(/\s+/)
        .every((word) => parts.includes(word));
    }
    return (['first_name', 'middle_name', 'last_name'] as const).every((part) =>
      plain(person[part]).includes(plain(wanted[part])),
    );
  });
}

const PROJECT_RULES: Record<string, Rule<SourceProject>> = {
  // Case doesn't count here, and accents do.
  advanced_text_search: (row, { search_text }: { search_text: string }) =>
    (row.project_title ?? '').toUpperCase().includes(search_text.toUpperCase()),
  agencies: (row, codes: string[]) => codes.includes(row.agency_ic_admin?.abbreviation ?? ''),
  appl_ids: (row, ids: number[]) => ids.includes(row.appl_id),
  exclude_subprojects: (row, isExcluded: boolean) => !isExcluded || row.subproject_id === null,
  fiscal_years: (row, years: number[]) => years.includes(row.fiscal_year),
  org_names: (row, names: string[]) =>
    names.some((name) =>
      plain(name)
        .split(' ')
        .every((word) =>
          plain(row.organization?.org_name)
            .split(' ')
            .some((held) => held.startsWith(word)),
        ),
    ),
  // Whole names in any case, with the spaces as they are on file: one typed for two finds nothing.
  org_names_exact_match: (row, names: string[]) =>
    names.some((name) => name.toUpperCase() === row.organization?.org_name?.toUpperCase()),
  pi_names: (row, names: NameParts[]) => names.some((name) => isNamed(row, name)),
  pi_profile_ids: (row, ids: number[]) =>
    (row.principal_investigators ?? []).some(({ profile_id }) => ids.includes(profile_id ?? 0)),
  // By prefix, from the start of the number or from its institute code, as on file: a number stored with a
  // space inside isn't found by its whole number typed without.
  project_nums: (row, numbers: string[]) =>
    numbers.some((number) =>
      [row.project_num, row.core_project_num, row.core_project_num?.slice(3)].some((held) =>
        held?.startsWith(number),
      ),
    ),
  sub_project_only: (row, isOnly: boolean) => !isOnly || row.subproject_id !== null,
  // It orders the rows and leaves none out.
  use_relevance: () => true,
};

const LINK_RULES: Record<string, Rule<SourcePublication>> = {
  core_project_nums: (link, cores: string[]) => cores.includes(link.coreproject),
  pmids: (link, pmids: number[]) => pmids.includes(link.pmid),
};

function matching<Row>(
  rows: readonly Row[],
  rules: Record<string, Rule<Row>>,
  { body }: NihRequest,
): Row[] {
  const criteria = Object.entries(body.criteria).map(([name, value]) => {
    const rule = rules[name];
    if (!rule) throw new Error(`The source doesn't know the criterion ${name}.`);
    return (row: Row) => rule(row, value as never);
  });
  return rows.filter((row) => criteria.every((meets) => meets(row)));
}

/** Serves both endpoints from whole sets of rows. A set left out is empty. */
export function serve(
  nih: FakeNih,
  {
    links = [],
    projects = [],
  }: { links?: readonly SourcePublication[]; projects?: readonly SourceProject[] },
): void {
  nih.projects((request) => pageOf(matching(projects, PROJECT_RULES, request), request));
  nih.publications((request) => pageOf(matching(links, LINK_RULES, request), request));
}

/** What each request asked, short enough to write out: its endpoint, its criteria, and where its page starts. */
export function askedOf({ requests }: FakeNih) {
  return requests.map(({ body, url }) => ({
    from: url.endsWith('/publications/search') ? 'publications' : 'projects',
    criteria: body.criteria,
    offset: body.offset,
    limit: body.limit,
  }));
}
