/**
 * @fileoverview What each coded value is read as when a bundled table settles it, and what is refused without
 * asking NIH. Values that have to be looked up are in `code-checks.test.ts`.
 * @module tests/services/codes/code-readings.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, describe, expect, it } from 'vitest';
import { useFakeClock } from '../../helpers/fake-clock.js';
import { useFakeNih } from '../../helpers/fake-nih.js';
import { type FilterInput, filtersFrom, refusal, resolve } from '../../helpers/filters.js';

useFakeClock();
const nih = useFakeNih();

afterEach(() => {
  expect(nih.requests).toEqual([]);
});

describe('a value already as the source spells it', () => {
  it.each([
    ['agencies', 'NCI'],
    ['agencies', 'NIH'],
    ['agencies', 'ALLCDC'],
    ['agencies', 'VA'],
    ['agencies', 'DM,BHP'],
    ['activity_codes', 'R01'],
    // On award rows, though not on NIH's published list.
    ['activity_codes', 'N01'],
    ['activity_codes', 'Z01'],
    ['activity_codes', 'Z02'],
    ['activity_codes', 'ZIA'],
    ['activity_codes', 'ZIB'],
    ['activity_codes', 'ZIC'],
    ['activity_codes', 'ZID'],
    ['activity_codes', 'ZIE'],
    ['activity_codes', 'ZIF'],
    ['activity_codes', 'ZIG'],
    ['activity_codes', 'ZIH'],
    ['activity_codes', 'ZII'],
    ['activity_codes', 'ZIJ'],
    ['activity_codes', 'ZIK'],
    ['activity_codes', 'R10'],
    ['activity_codes', 'Y01'],
    ['activity_codes', 'OT3'],
    ['activity_codes', 'IS1'],
    ['award_types', '4'],
    ['funding_mechanisms', 'NSRDC'],
    ['spending_categories', '40'],
    ['organization_types', '10'],
    ['organization_types', 'SCHOOLS OF MEDICINE'],
    ['departments', 'NONE'],
    ['org_states', 'MN'],
    ['org_countries', 'UNITED STATES'],
    ['org_countries', 'CONGO'],
    ['org_countries', 'NIGER'],
    ['org_countries', 'NIGERIA'],
    ['org_countries', 'KOREA REP OF'],
    ['org_countries', 'IRAN'],
    ['org_countries', 'MYANMAR'],
  ])('sends %s %j as it is and reports nothing', async (filter, value) => {
    const { codeResolution, filters } = await resolve({ [filter]: [value] });
    expect(filters).toEqual(filtersFrom({ [filter]: [value] }));
    expect(codeResolution).toEqual([]);
  });
});

describe('a plain respelling', () => {
  it.each([
    ['agencies', 'nci', 'NCI'],
    ['agencies', 'dm,bhp', 'DM,BHP'],
    ['agencies', 'National Cancer Institute', 'NCI'],
    ['agencies', 'national heart, lung, and blood institute', 'NHLBI'],
    ['agencies', 'National  Eye Institute', 'NEI'],
    ['agencies', 'Centers for Disease Control and Prevention', 'ALLCDC'],
    ['agencies', 'CDC', 'ALLCDC'],
    ['agencies', 'cdc', 'ALLCDC'],
    ['agencies', 'SAMSHA', 'SAMHSA'],
    ['activity_codes', 'k99', 'K99'],
    ['award_types', '4c', '4C'],
    ['funding_mechanisms', 'sb', 'SB'],
    ['funding_mechanisms', 'research centers', 'RC'],
    ['funding_mechanisms', 'Training, Individual', 'TR'],
    // How award rows spell it, which is not its name in NIH's documentation.
    ['funding_mechanisms', 'r and d contracts', 'NSRDC'],
    ['funding_mechanisms', 'OTHER', 'Other'],
    ['spending_categories', "ALZHEIMER'S DISEASE", '40'],
    ['organization_types', 'np', 'NP'],
    ['organization_types', 'schools of medicine', 'SCHOOLS OF MEDICINE'],
    ['organization_types', 'domestic higher education', 'Domestic Higher Education'],
    // The source stores two spaces in this one.
    [
      'organization_types',
      'College of Social and Behavioral Sciences',
      'COLLEGE OF  SOCIAL AND BEHAVIORAL SCIENCES',
    ],
    ['departments', 'internal medicine/medicine', 'INTERNAL MEDICINE/MEDICINE'],
    ['org_states', 'mn', 'MN'],
    ['org_states', 'new mexico', 'NM'],
    ['org_states', 'District of Columbia', 'DC'],
    ['org_states', 'Puerto Rico', 'PR'],
    ['org_countries', 'Tanzania', 'TANZANIA U REP'],
    ['org_countries', 'TZ', 'TANZANIA U REP'],
    ['org_countries', 'TZA', 'TANZANIA U REP'],
    ['org_countries', 'Democratic Republic of the Congo', 'CONGO DEM REP'],
    ['org_countries', 'CD', 'CONGO DEM REP'],
    ['org_countries', 'Dominican Republic', 'DOMINICAN REP'],
    ['org_countries', "Côte d'Ivoire", "COTE D'IVOIRE"],
    ['org_countries', 'Ivory Coast', "COTE D'IVOIRE"],
    ['org_countries', 'Burkina Faso', 'BURKINA'],
    ['org_countries', 'Saint Lucia', 'ST LUCIA'],
    ['org_countries', 'Trinidad and Tobago', 'TRINIDAD/TOBA'],
    ['org_countries', 'Papua New Guinea', 'PAPUA N GUINEA'],
    ['org_countries', 'Federated States of Micronesia', 'FED MICRONESIA'],
    ['org_countries', 'Saint Kitts and Nevis', 'ST KITTS/NEVIS'],
    ['org_countries', 'Czechia', 'CZECH REPUBLIC'],
    ['org_countries', 'Türkiye', 'TURKEY'],
    ['org_countries', 'Russian Federation', 'RUSSIA'],
    ['org_countries', 'Viet Nam', 'VIETNAM'],
    ['org_countries', 'Swaziland', 'ESWATINI'],
    ['org_countries', 'USA', 'UNITED STATES'],
    ['org_countries', 'US', 'UNITED STATES'],
    ['org_countries', 'United States of America', 'UNITED STATES'],
    ['org_countries', 'UK', 'UNITED KINGDOM'],
    ['org_countries', 'GB', 'UNITED KINGDOM'],
    ['org_countries', 'Great Britain', 'UNITED KINGDOM'],
    ['org_countries', 'Iran', 'IRAN'],
    ['org_countries', 'Myanmar', 'MYANMAR'],
    ['org_countries', 'New Zealand', 'NEW ZEALAND'],
  ])('sends %s %j as %j with no note', async (filter, value, sentAs) => {
    const { codeResolution, filters } = await resolve({ [filter]: [value] });
    expect(filters).toEqual(filtersFrom({ [filter]: [sentAs] }));
    expect(codeResolution).toEqual([
      { input: filter, value, sent_as: sentAs, status: 'normalized', note: null },
    ]);
  });
});

describe('a core number typed in another form', () => {
  it.each(['r01ca900001', 'R01-CA-900001'])(
    'has no note for %j, which widens nothing',
    async (value) => {
      const { codeResolution, filters } = await resolve({ project_nums: [value] });
      expect(filters.project_nums).toEqual(['R01CA900001']);
      expect(codeResolution).toEqual([
        {
          input: 'project_nums',
          value,
          sent_as: 'R01CA900001',
          status: 'normalized',
          note: null,
        },
      ]);
    },
  );
});

describe('a grant number as papers write it', () => {
  const FILLED =
    'The serial number 90001 was filled to six digits, as 090001. If it had lost a digit, the grant meant is another one.';

  it.each([
    // Only words were dropped, and what is left was typed whole.
    ['NIH grant no. R01CA900001', 'R01CA900001', null],
    ['(R01 CA900001/CA/NCI NIH HHS/United States).', 'R01CA900001', null],
    ['5/R01/CA900001/03', 'R01CA900001', 'Covers every year of the grant.'],
    // A type digit is on one award's number, so it says as much as a year does.
    ['5R01CA900001', 'R01CA900001', 'Covers every year of the grant.'],
    [
      'NIH 5 RO1 CA900001',
      'R01CA900001',
      'The activity code RO1 was read as R01. Covers every year of the grant.',
    ],
    ['1R01CA900001-01A1 to TL', 'R01CA900001', 'Covers every year of the grant.'],
    ['R01CA900001 to T.L.', 'R01CA900001', null],
    ['R01 CA90001', 'R01CA090001', FILLED],
    ['RO1CA900001', 'R01CA900001', 'The activity code RO1 was read as R01.'],
    ['R01CA9OOO01', 'R01CA900001', 'The serial number 9OOO01 was read as 900001.'],
    [
      'NIH RO1 CA-90001-05A1',
      'R01CA090001',
      `The activity code RO1 was read as R01. ${FILLED} Covers every year of the grant.`,
    ],
  ])('sends %j as %s and says what was changed: %j', async (value, sentAs, note) => {
    const { codeResolution, filters } = await resolve({ project_nums: [value] });
    expect(filters.project_nums).toEqual([sentAs]);
    expect(codeResolution).toEqual([
      { input: 'project_nums', value, sent_as: sentAs, status: 'normalized', note },
    ]);
  });
});

describe('base contract numbers in project_nums', () => {
  it.each(['272201400008C', 'HHSP233201500059I', '75N93019C00051'])(
    'sends %j as-is with no code_resolution',
    async (value) => {
      const { codeResolution, filters } = await resolve({ project_nums: [value] });
      expect(filters.project_nums).toEqual([value]);
      expect(codeResolution).toEqual([]);
    },
  );

  it.each(['HHSN272201400008C', 'HHSN-272-2014-00008C'])(
    'strips HHSN from %j and reports it in code_resolution',
    async (value) => {
      const { codeResolution, filters } = await resolve({ project_nums: [value] });
      expect(filters.project_nums).toEqual(['272201400008C']);
      expect(codeResolution).toEqual([
        {
          input: 'project_nums',
          value,
          sent_as: '272201400008C',
          status: 'normalized',
          note: 'The HHSN prefix was dropped so 272201400008C matches both prefixed and unprefixed RePORTER rows.',
        },
      ]);
    },
  );

  it('expands a 5-digit N contract base to both spellings and reports only the added companion when already canonical', async () => {
    const { codeResolution, filters } = await resolve({ project_nums: ['N01HC95160'] });
    expect(filters.project_nums).toEqual(['N01HC95160', 'N01HC095160']);
    expect(codeResolution).toEqual([
      {
        input: 'project_nums',
        value: 'N01HC95160',
        sent_as: 'N01HC095160',
        status: 'normalized',
        note: 'Added alongside N01HC95160 because RePORTER filed pre-FY2007 award-years under N01HC095160.',
      },
    ]);
  });

  it('expands a respelled 5-digit N contract base and reports both primary normalization and companion', async () => {
    const { codeResolution, filters } = await resolve({ project_nums: ['NO1-HC-95160'] });
    expect(filters.project_nums).toEqual(['N01HC95160', 'N01HC095160']);
    expect(codeResolution).toEqual([
      {
        input: 'project_nums',
        value: 'NO1-HC-95160',
        sent_as: 'N01HC95160',
        status: 'normalized',
        note: 'The activity code NO1 was read as N01.',
      },
      {
        input: 'project_nums',
        value: 'NO1-HC-95160',
        sent_as: 'N01HC095160',
        status: 'normalized',
        note: 'Added alongside N01HC95160 because RePORTER filed pre-FY2007 award-years under N01HC095160.',
      },
    ]);
  });

  it('reports nothing when both 5-digit and 6-digit N spellings are given explicitly', async () => {
    const { codeResolution, filters } = await resolve({
      project_nums: ['N01HC95160', 'N01HC095160'],
    });
    expect(filters.project_nums).toEqual(['N01HC95160', 'N01HC095160']);
    expect(codeResolution).toEqual([]);
  });
});

describe('a value that stands for something wider', () => {
  it.each([
    ['CA', 'NCI'],
    ['HL', 'NHLBI'],
    ['GM', 'NIGMS'],
    ['gm', 'NIGMS'],
    ['PE', 'DM,BHP'],
  ])('reads the grant-number code %j as %s and says so', async (value, sentAs) => {
    const { codeResolution, filters } = await resolve({ agencies: [value] });
    expect(filters.agencies).toEqual([sentAs]);
    expect(codeResolution).toEqual([
      {
        input: 'agencies',
        value,
        sent_as: sentAs,
        status: 'normalized',
        note: expect.stringContaining(sentAs),
      },
    ]);
  });

  it('widens an award number to its grant and says so', async () => {
    const { codeResolution, filters } = await resolve({ project_nums: ['5R01CA900001-03S1'] });
    expect(filters.project_nums).toEqual(['R01CA900001']);
    expect(codeResolution).toEqual([
      {
        input: 'project_nums',
        value: '5R01CA900001-03S1',
        sent_as: 'R01CA900001',
        status: 'normalized',
        note: expect.stringMatching(/every year/),
      },
    ]);
  });
});

describe('several values', () => {
  it('sends one code once, however many ways it was spelled', async () => {
    const { codeResolution, filters } = await resolve({
      agencies: ['CA', 'NCI', 'nci', 'NIA'],
      project_nums: ['R01CA900001', '5R01CA900001-03'],
    });
    expect(filters.agencies).toEqual(['NCI', 'NIA']);
    expect(filters.project_nums).toEqual(['R01CA900001']);
    expect(codeResolution.map(({ value }) => value)).toEqual(['CA', 'nci', '5R01CA900001-03']);
  });

  it('accepts six intramural activity codes at once without any lookup', async () => {
    const codes = ['ZIA', 'ZIB', 'ZIC', 'ZIE', 'ZIG', 'Z01'];
    const { codeResolution, filters } = await resolve({ activity_codes: codes });
    expect(filters.activity_codes).toEqual(codes);
    expect(codeResolution).toEqual([]);
  });

  it.each(['South Korea', 'Republic of Korea', 'KR', 'KOR'])(
    'expands %j to both SOUTH KOREA and KOREA REP OF',
    async (value) => {
      const { codeResolution, filters } = await resolve({ org_countries: [value] });
      expect(filters.org_countries).toEqual(['SOUTH KOREA', 'KOREA REP OF']);
      expect(codeResolution).toEqual([
        { input: 'org_countries', value, sent_as: 'SOUTH KOREA', status: 'normalized', note: null },
        {
          input: 'org_countries',
          value,
          sent_as: 'KOREA REP OF',
          status: 'normalized',
          note: expect.stringMatching(/KOREA REP OF/),
        },
      ]);
    },
  );

  it('expands SOUTH KOREA to include KOREA REP OF and reports only the added spelling', async () => {
    const { codeResolution, filters } = await resolve({ org_countries: ['SOUTH KOREA'] });
    expect(filters.org_countries).toEqual(['SOUTH KOREA', 'KOREA REP OF']);
    expect(codeResolution).toEqual([
      {
        input: 'org_countries',
        value: 'SOUTH KOREA',
        sent_as: 'KOREA REP OF',
        status: 'normalized',
        note: expect.stringMatching(/KOREA REP OF/),
      },
    ]);
  });

  it('reports nothing when both SOUTH KOREA and KOREA REP OF are already given', async () => {
    const { codeResolution, filters } = await resolve({
      org_countries: ['SOUTH KOREA', 'KOREA REP OF'],
    });
    expect(filters.org_countries).toEqual(['SOUTH KOREA', 'KOREA REP OF']);
    expect(codeResolution).toEqual([]);
  });

  it('leaves every filter without codes as it was', async () => {
    const input: FilterInput = {
      text: 'marsh',
      fiscal_years: [2024],
      org_names: ['westermoor'],
      opportunity_numbers: ['par-00-001'],
      award_amount_min: 5,
    };
    const { codeResolution, filters } = await resolve({ ...input, agencies: ['nci'] });
    expect(filters).toEqual(filtersFrom({ ...input, agencies: ['NCI'] }));
    expect(codeResolution).toHaveLength(1);
  });
});

describe('ambiguous_code', () => {
  it.each([
    ...['CB', 'CM', 'CN', 'CO', 'CP'].map((value) => ({ value, parent: 'NCI' })),
    ...['HB', 'HC', 'HR', 'HV'].map((value) => ({ value, parent: 'NHLBI' })),
    ...['SM', 'SP', 'SU'].map((value) => ({ value, parent: 'SAMHSA' })),
    { value: 'cb', parent: 'NCI' },
  ])('refuses $value, a part of $parent that cannot be filtered', async ({ parent, value }) => {
    const error = await refusal({ agencies: [value] });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toEqual({
      reason: 'ambiguous_code',
      ambiguous: [{ input: 'agencies', value, parent }],
    });
    expect(error.message).toContain(`"${value}"`);
    expect(error.message).toContain(parent);
  });

  it('lists every such code of the call, before anything is looked up', async () => {
    const error = await refusal({ agencies: ['CB', 'NCI', 'ZZZ', 'HV'] });
    expect(error.data?.ambiguous).toEqual([
      { input: 'agencies', value: 'CB', parent: 'NCI' },
      { input: 'agencies', value: 'HV', parent: 'NHLBI' },
    ]);
  });

  it('is about agencies only: CO is Colorado as a state and construction as a mechanism', async () => {
    const { codeResolution, filters } = await resolve({
      funding_mechanisms: ['CO'],
      org_states: ['CO'],
    });
    expect(filters).toMatchObject({ funding_mechanisms: ['CO'], org_states: ['CO'] });
    expect(codeResolution).toEqual([]);
  });
});

describe('unknown_code without a lookup', () => {
  it('points from the retired category 98 to the one that took its place', async () => {
    const error = await refusal({ spending_categories: ['40', '98'] });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toEqual({
      reason: 'unknown_code',
      rejected: [
        {
          input: 'spending_categories',
          value: '98',
          why: expect.stringMatching(/retired/),
          topic: 'spending_categories',
          suggestions: [{ code: '5680', name: 'Biodefense and Related Countermeasures' }],
        },
      ],
    });
    expect(error.message).toContain('5680');
  });

  it('refuses a category name that is in no table, and suggests close ones', async () => {
    const error = await refusal({ spending_categories: ['Virus'] });
    expect(error.data).toEqual({
      reason: 'unknown_code',
      rejected: [
        {
          input: 'spending_categories',
          value: 'Virus',
          why: expect.stringMatching(/\S/),
          topic: 'spending_categories',
          // Names that contain "VIRUS" before those that only open with "VI", the shortest first.
          suggestions: [
            { code: '3617', name: 'Zika Virus' },
            { code: '4835', name: 'Coronaviruses' },
            { code: '789', name: 'Orthopoxviruses' },
            { code: '891', name: 'West Nile Virus' },
            { code: '5014', name: 'Coronaviruses Vaccines' },
          ],
        },
      ],
    });
  });

  it.each(['32768', '99999999999999999999'])(
    'refuses category %s, an id the source cannot read',
    async (value) => {
      const error = await refusal({ spending_categories: [value] });
      expect(error.data).toMatchObject({
        reason: 'unknown_code',
        rejected: [{ input: 'spending_categories', value, topic: 'spending_categories' }],
      });
      expect(error.message).toContain('32767');
    },
  );

  it('lists every refused value of the call', async () => {
    const error = await refusal({ spending_categories: ['98', '40', 'Moonbeams', '32768'] });
    expect(error.data).toMatchObject({
      rejected: [{ value: '98' }, { value: 'Moonbeams' }, { value: '32768' }],
    });
    for (const value of ['98', 'Moonbeams', '32768']) {
      expect(error.message).toContain(`"${value}"`);
    }
  });

  it.each(['\u0301', '\u0308', '...', '-', "'"])(
    'refuses a country without a searchable key %j',
    async (value) => {
      const error = await refusal({ org_countries: ['France', value, 'Atlantis'] });
      expect(error.data).toMatchObject({
        reason: 'unknown_code',
        rejected: [{ input: 'org_countries', value, topic: 'countries', suggestions: [] }],
      });
      expect(error.message).toContain(`"${value}"`);
    },
  );

  it.each(['England', 'Scotland', 'Wales', 'Northern Ireland'])(
    'refuses UK constituent nation %j and suggests UNITED KINGDOM without a lookup',
    async (value) => {
      const error = await refusal({ org_countries: [value] });
      expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
      expect(error.data).toEqual({
        reason: 'unknown_code',
        rejected: [
          {
            input: 'org_countries',
            value,
            why: expect.stringMatching(/UNITED KINGDOM/),
            topic: 'countries',
            suggestions: [{ code: 'UNITED KINGDOM', name: 'United Kingdom' }],
          },
        ],
      });
      expect(error.message).toContain('UNITED KINGDOM');
    },
  );

  it.each([
    ['Puerto Rico', 'PR'],
    ['Guam', 'GU'],
    ['Virgin Islands', 'VI'],
    ['U.S. Virgin Islands', 'VI'],
    ['American Samoa', 'AS'],
    ['Northern Mariana Islands', 'MP'],
    ['PR', 'PR'],
    ['GU', 'GU'],
    ['VI', 'VI'],
    ['AS', 'AS'],
    ['MP', 'MP'],
  ])(
    'refuses US territory %j and points to org_states %s without a lookup',
    async (value, stateCode) => {
      const error = await refusal({ org_countries: [value] });
      expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
      expect(error.data).toEqual({
        reason: 'unknown_code',
        rejected: [
          {
            input: 'org_countries',
            value,
            why: expect.stringMatching(/org_states/),
            topic: 'states',
            suggestions: [{ code: stateCode, name: expect.stringMatching(/\S/) }],
          },
        ],
      });
      expect(error.message).toContain('org_states');
      expect(error.message).toContain(stateCode);
    },
  );
});

describe('too_many_unlisted_codes', () => {
  it('counts unlisted values over all filters, study sections included', async () => {
    const error = await refusal({
      agencies: ['NCI', 'ZZZ'],
      activity_codes: ['Q01', 'Q02'],
      study_sections: ['IMGN', 'TIDE'],
      departments: ['TIDAL STUDIES'],
    });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data?.reason).toBe('too_many_unlisted_codes');
    expect(error.data?.limit).toBe(5);
    const unlisted = error.data?.unlisted as { input: string; value: string }[];
    expect(unlisted.toSorted((a, b) => a.value.localeCompare(b.value))).toEqual([
      { input: 'study_sections', value: 'IMGN' },
      { input: 'activity_codes', value: 'Q01' },
      { input: 'activity_codes', value: 'Q02' },
      { input: 'departments', value: 'TIDAL STUDIES' },
      { input: 'study_sections', value: 'TIDE' },
      { input: 'agencies', value: 'ZZZ' },
    ]);
    for (const { value } of unlisted) expect(error.message).toContain(value);
    expect(error.message).not.toContain('NCI');
  });
});
