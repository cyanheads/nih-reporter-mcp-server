/**
 * @fileoverview What `ReporterService` sends to NIH, and how it reads the rows and links that come back.
 * @module tests/services/reporter/reporter-requests.test
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  getReporterService,
  type ProjectSearchRequest,
} from '@/services/reporter/reporter-service.js';
import { projectRow, projectRows, publicationRow } from '../../fixtures/source-rows.js';
import { openCall } from '../../helpers/calls.js';
import { useFakeNih } from '../../helpers/fake-nih.js';

const { version } = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
) as { version: string };

const nih = useFakeNih({ requestIntervalMs: 0 });

const search = (overrides: Partial<ProjectSearchRequest> = {}) =>
  getReporterService().searchProjects(
    { criteria: { agencies: ['NCI'] }, fields: ['ProjectTitle'], limit: 25, ...overrides },
    openCall(),
  );

const searchLinks = (overrides: { limit?: number; offset?: number } = {}) =>
  getReporterService().searchPublications(
    { criteria: { core_project_nums: ['R01CA900001'] }, limit: 25, ...overrides },
    openCall(),
  );

describe('project search requests', () => {
  it('posts JSON to the project endpoint and says which software is asking', async () => {
    nih.projects([]);
    await search();

    const [request] = nih.requests;
    expect(nih.requests).toHaveLength(1);
    expect(request?.method).toBe('POST');
    expect(request?.url).toBe('https://api.reporter.nih.gov/v2/projects/search');
    expect(request?.headers.get('content-type')).toBe('application/json');
    expect(request?.headers.get('accept')).toBe('application/json');
    expect(request?.headers.get('user-agent')).toBe(
      `nih-reporter-mcp-server/${version} (+https://github.com/cyanheads/nih-reporter-mcp-server)`,
    );
  });

  it('puts no email address in any header', async () => {
    nih.projects([]);
    await search();
    expect([...(nih.requests[0]?.headers ?? [])].flat().join('\n')).not.toContain('@');
  });

  it('sends the criteria as given, from the first row unless told otherwise', async () => {
    nih.projects([]);
    await search({ criteria: { agencies: ['NCI'], fiscal_years: [2023, 2024] } });
    expect(nih.requests[0]?.body).toMatchObject({
      criteria: { agencies: ['NCI'], fiscal_years: [2023, 2024] },
      limit: 25,
      offset: 0,
    });
  });

  it.each([
    { fields: ['ProjectTitle', 'AwardAmount'], sent: 'ApplId AwardAmount FiscalYear ProjectTitle' },
    { fields: ['FiscalYear', 'ApplId', 'ProjectTitle'], sent: 'ApplId FiscalYear ProjectTitle' },
    { fields: [], sent: 'ApplId FiscalYear' },
  ])('asks for ApplId and FiscalYear once each beside $fields', async ({ fields, sent }) => {
    nih.projects([]);
    await search({ fields });
    expect(nih.requests[0]?.body.include_fields?.toSorted().join(' ')).toBe(sent);
  });

  it('sends no sort when none was asked for', async () => {
    nih.projects([]);
    await search({ criteria: { agencies: ['NCI'], use_relevance: true } });
    expect(nih.requests[0]?.body.criteria).toEqual({ agencies: ['NCI'], use_relevance: true });
    expect(nih.requests[0]?.body).not.toHaveProperty('sort_field');
    expect(nih.requests[0]?.body).not.toHaveProperty('sort_order');
  });

  it('names the sort field and its direction', async () => {
    nih.projects([]);
    await search({ sort: { field: 'award_amount', order: 'desc' } });
    expect(nih.requests[0]?.body).toMatchObject({
      sort_field: 'award_amount',
      sort_order: 'desc',
    });
  });

  it.each([
    { limit: 499, offset: 0, sent: 499 },
    { limit: 500, offset: 0, sent: 500 },
    { limit: 501, offset: 0, sent: 500 },
    { limit: 500, offset: 14_500, sent: 500 },
    { limit: 500, offset: 14_501, sent: 499 },
    { limit: 25, offset: 14_990, sent: 10 },
    { limit: 25, offset: 14_999, sent: 1 },
  ])('cuts $limit rows at offset $offset to $sent', async ({ limit, offset, sent }) => {
    nih.projects(() => ({ body: { meta: { total: 72_478 }, results: [] } }));
    await search({ limit, offset });
    expect(nih.requests[0]?.body).toMatchObject({ limit: sent, offset });
  });
});

describe('publication search requests', () => {
  it('posts to the publication endpoint, newest article first', async () => {
    nih.publications([]);
    await searchLinks();
    expect(nih.requests[0]?.url).toBe('https://api.reporter.nih.gov/v2/publications/search');
    expect(nih.requests[0]?.body).toMatchObject({
      criteria: { core_project_nums: ['R01CA900001'] },
      limit: 25,
      offset: 0,
      sort_field: 'pmid',
      sort_order: 'desc',
    });
  });

  it.each([
    { limit: 501, offset: 0, sent: 500 },
    { limit: 500, offset: 9500, sent: 500 },
    { limit: 500, offset: 9501, sent: 499 },
    { limit: 25, offset: 9999, sent: 1 },
  ])('cuts $limit links at offset $offset to $sent', async ({ limit, offset, sent }) => {
    nih.publications(() => ({ body: { meta: { total: 21_114 }, results: [] } }));
    await searchLinks({ limit, offset });
    expect(nih.requests[0]?.body).toMatchObject({ limit: sent, offset });
  });
});

describe('project rows', () => {
  it('returns the page, the total of the whole set, and the rows as NIH spells them', async () => {
    nih.projects(projectRows(40, (index) => ({ project_title: `Study ${index}` })));
    const page = await search({ limit: 2, offset: 10 });
    expect(page).toEqual({
      rows: [
        { appl_id: 10_000_011, fiscal_year: 2024, project_title: 'Study 10' },
        { appl_id: 10_000_012, fiscal_year: 2024, project_title: 'Study 11' },
      ],
      searchUrl: 'https://reporter.nih.gov/search/Fake-Search_Id/projects',
      total: 40,
    });
  });

  it('keeps nested people, organizations, and funders, and drops what no tool reads', async () => {
    nih.projects([projectRow()]);
    const { rows } = await search({
      fields: ['AgencyIcAdmin', 'AgencyIcFundings', 'Organization', 'PrincipalInvestigators'],
    });
    expect(rows).toEqual([
      {
        agency_ic_admin: { abbreviation: 'NCI', code: 'CA', name: 'National Cancer Institute' },
        agency_ic_fundings: [
          {
            abbreviation: 'NCI',
            code: 'CA',
            fy: 2024,
            name: 'NATIONAL CANCER INSTITUTE',
            total_cost: 450_000,
          },
        ],
        appl_id: 10_000_001,
        fiscal_year: 2024,
        organization: {
          dept_type: 'BIOCHEMISTRY',
          org_city: 'LAKEHOLLOW',
          org_country: 'UNITED STATES',
          org_ipf_code: '9900001',
          org_name: 'NORTH LAKEHOLLOW STATE UNIVERSITY',
          org_state: 'MN',
          primary_uei: 'ZZTESTUEI001',
        },
        principal_investigators: [
          {
            first_name: 'Quillon',
            is_contact_pi: true,
            last_name: 'Marrowby',
            middle_name: '',
            profile_id: 99_000_001,
          },
        ],
      },
    ]);
  });

  it('reads every field but the two ids as null when NIH holds nothing', async () => {
    const empty = Object.fromEntries(Object.keys(projectRow()).map((field) => [field, null]));
    const row = { ...empty, appl_id: 10_000_001, fiscal_year: 1990 };
    nih.projects(() => ({ body: { meta: { total: 1 }, results: [row] } }));
    const { rows } = await search();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      agency_ic_fundings: null,
      appl_id: 10_000_001,
      award_amount: null,
      fiscal_year: 1990,
      organization: null,
      principal_investigators: null,
      project_title: null,
      spending_categories: null,
    });
  });

  it('reads nulls inside nested records', async () => {
    const [person] = projectRow().principal_investigators ?? [];
    const [funder] = projectRow().agency_ic_fundings ?? [];
    if (!person || !funder) throw new Error('The default row has a person and a funder.');
    nih.projects([
      projectRow({
        agency_ic_fundings: [
          { ...funder, total_cost: null },
          { ...funder, abbreviation: 'NIA', code: 'AG', total_cost: 1 },
        ],
        principal_investigators: [{ ...person, first_name: null, profile_id: null }],
      }),
    ]);
    const { rows } = await search({ fields: ['AgencyIcFundings', 'PrincipalInvestigators'] });
    expect(rows[0]?.agency_ic_fundings?.map(({ code, total_cost }) => [code, total_cost])).toEqual([
      ['CA', null],
      ['AG', 1],
    ]);
    expect(rows[0]?.principal_investigators?.[0]).toMatchObject({
      first_name: null,
      last_name: 'Marrowby',
      profile_id: null,
    });
  });

  it('leaves a missing field missing', async () => {
    nih.projects(() => ({
      body: { meta: { total: 1 }, results: [{ appl_id: 10_000_001, fiscal_year: 2024 }] },
    }));
    const { rows } = await search({ fields: ['AwardAmount', 'Organization'] });
    expect(rows).toEqual([{ appl_id: 10_000_001, fiscal_year: 2024 }]);
  });

  it('reads `results: null` as an empty page', async () => {
    nih.projects(() => ({ body: { meta: { total: 0 }, results: null } }));
    expect(await search()).toEqual({ rows: [], searchUrl: null, total: 0 });
  });

  it.each([
    ['one slash short', 'https:/reporter.nih.gov/search/a_B-1/projects'],
    ['already whole', 'https://reporter.nih.gov/search/a_B-1/projects'],
  ])('returns a link that arrives %s', async (_, url) => {
    nih.projects(() => ({ body: { meta: { properties: { URL: url }, total: 0 }, results: [] } }));
    expect((await search()).searchUrl).toBe('https://reporter.nih.gov/search/a_B-1/projects');
  });

  it.each([
    ['still does not parse', { properties: { URL: 'https:/' } }],
    ['is not a link', { properties: { URL: 'search/a_B-1/projects' } }],
    ['is empty', { properties: { URL: '' } }],
    ['is null', { properties: { URL: null } }],
    ['is missing', { properties: {} }],
    ['has nowhere to be', {}],
  ])('returns no link when it %s', async (_, meta) => {
    nih.projects(() => ({ body: { meta: { ...meta, total: 0 }, results: [] } }));
    expect((await search()).searchUrl).toBeNull();
  });
});

describe('publication rows', () => {
  it('renames the source fields and keeps the newest article first', async () => {
    nih.publications([
      publicationRow({ pmid: 38_000_002 }),
      publicationRow({ applid: 10_000_009, coreproject: 'U54AG900002', pmid: 39_000_007 }),
      publicationRow({ pmid: 38_000_001 }),
    ]);
    expect(await searchLinks({ limit: 2 })).toEqual({
      links: [
        { appl_id: 10_000_009, core_project_num: 'U54AG900002', pmid: 39_000_007 },
        { appl_id: 10_000_001, core_project_num: 'R01CA900001', pmid: 38_000_002 },
      ],
      total: 3,
    });
  });

  it('searches by article as well as by grant', async () => {
    nih.publications([publicationRow()]);
    await getReporterService().searchPublications(
      { criteria: { pmids: [39_000_001] }, limit: 5 },
      openCall(),
    );
    expect(nih.requests[0]?.body.criteria).toEqual({ pmids: [39_000_001] });
  });

  it('reads `results: null` as no links', async () => {
    nih.publications(() => ({ body: { meta: { total: 0 }, results: null } }));
    expect(await searchLinks()).toEqual({ links: [], total: 0 });
  });
});
