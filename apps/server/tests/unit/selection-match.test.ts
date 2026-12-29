import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyRequirement, type Candidate } from '../../src/modules/match/domain.js';
import { message } from '../../src/modules/match/messages/index.js';
import { matchSchemes } from '../../src/modules/match/records/match.js';

const candidate: Candidate = {
  code: 'BOOTH-1',
  specifications: {
    lengthMm: 6000,
    widthMm: 3000,
    heightMm: 3500,
    areaM2: 18,
    openingCount: 2,
    productSystemId: 'fs62',
    productSystemLabel: 'FS62',
  },
  images: [],
  styleId: null,
  industryIds: [],
  budgetTierId: null,
  zoneIds: [],
  featureIds: [],
  keywords: [],
  description: '',
};

test('complete size selection excludes differing heights and rotated footprints independently of venue height', () => {
  const spaces = [{ id: 'size', label: '6 × 3 × 3.5 m', lengthMm: 6000, widthMm: 3000, heightMm: 3500 }];
  const higher = { ...candidate, code: 'HIGH', specifications: { ...candidate.specifications, heightMm: 4500 } };
  const rotated = { ...candidate, code: 'ROTATED', specifications: { ...candidate.specifications, lengthMm: 3000, widthMm: 6000 } };
  const requirement = {
    ...emptyRequirement(),
    boothSpaceId: 'size',
    lengthMm: 6000,
    widthMm: 3000,
    areaM2: 18,
    maxHeightMm: 5000,
    openingCount: 2,
  };
  const result = matchSchemes([candidate, higher, rotated], requirement, 'filtered', false, undefined, spaces);
  assert.deepEqual(
    result.items.map(item => item.code),
    ['BOOTH-1'],
  );
  assert.equal(result.diagnostics.exclusions.dimensions, 2);
  assert.equal(result.diagnostics.exclusions.height, 0);
  assert.equal(matchSchemes([candidate], { ...requirement, maxHeightMm: 3000 }, 'filtered', false, undefined, spaces).status, 'no_match');
});

test('equal area does not hide an excessive deviation in either dimension', () => {
  const requirement = { ...emptyRequirement(), lengthMm: 9000, widthMm: 2000, areaM2: 18 };
  const result = matchSchemes([candidate], requirement, 'filtered', false);
  assert.equal(result.status, 'no_match');
  assert.equal(result.counts.total, 0);
});

test('within-threshold dimension changes remain references with explicit differences', () => {
  const requirement = { ...emptyRequirement(), lengthMm: 7500, widthMm: 3000, areaM2: 22.5 };
  const result = matchSchemes([candidate], requirement, 'filtered', false);
  assert.equal(result.items[0]?.matchType, 'reference');
  assert.ok(result.items[0]?.differences.some(difference => difference.field === 'lengthMm'));
});

test('incomplete structural information never produces a direct match', () => {
  const requirement = { ...emptyRequirement(), lengthMm: 6000, widthMm: 3000, areaM2: 18 };
  const result = matchSchemes([candidate], requirement, 'filtered', false);
  assert.equal(result.items[0]?.matchType, 'reference');
  assert.ok(result.items[0]?.pendingConfirmations.length);
});

test('matching opening counts and complete structural requirements produce a direct match', () => {
  const requirement = { ...emptyRequirement(), lengthMm: 6000, widthMm: 3000, areaM2: 18, maxHeightMm: 4000, openingCount: 2 };
  const result = matchSchemes([candidate], requirement, 'filtered', false);
  assert.equal(result.items[0]?.matchType, 'direct');
  assert.deepEqual(result.missingFields, []);
  assert.deepEqual(result.items[0]?.differences, []);
});

test('different opening counts remain a reference with a count difference', () => {
  const requirement = { ...emptyRequirement(), lengthMm: 6000, widthMm: 3000, areaM2: 18, maxHeightMm: 4000, openingCount: 3 };
  const result = matchSchemes([candidate], requirement, 'filtered', false);
  assert.equal(result.items[0]?.matchType, 'reference');
  assert.ok(result.items[0]?.differences.some(difference => difference.field === 'openingCount'));
});

test('opening match ranks ahead of soft preferences at equal deviation even without a height limit', () => {
  const candidates = ['A', 'B', 'C', 'D'].map(code => ({
    ...candidate,
    code,
    styleId: code === 'D' ? null : 'style',
    specifications: { ...candidate.specifications, openingCount: code === 'D' ? 2 : 1 },
  }));
  const base = { ...emptyRequirement(), lengthMm: 6000, widthMm: 3000, areaM2: 18 };
  const top = (filter: Partial<typeof base>) => matchSchemes(candidates, { ...base, ...filter }, 'filtered', false).items;
  assert.deepEqual(
    top({ openingCount: 2 }).map(i => i.code),
    ['D', 'A', 'B'],
  );
  assert.equal(top({ openingCount: 2, styleIds: ['style'] })[0]?.code, 'D');
  const first = top({ openingCount: 2, maxHeightMm: 4000 })[0];
  assert.deepEqual([first?.code, first?.matchType], ['D', 'direct']);
  for (const openingCount of [null, 3]) {
    const items = top({ openingCount });
    assert.deepEqual(
      items.map(i => i.code),
      ['A', 'B', 'C'],
    );
    assert.ok(items.every(i => i.matchType === 'reference'));
  }
});

test('required tags exclude schemes without the tag and keep schemes that have it', () => {
  const requirement = { ...emptyRequirement(), requiredZoneIds: ['storage'] };
  const tagged = { ...candidate, code: 'TAGGED', zoneIds: ['storage'] };
  const result = matchSchemes([candidate, tagged], requirement, 'filtered', false);
  assert.deepEqual(
    result.items.map(item => item.code),
    ['TAGGED'],
  );
  assert.equal(result.diagnostics.exclusions.tags, 1);
});

test('ranking preserves direct matches, differences, preference misses and overlapping exclusion counts', () => {
  const requirement = {
    ...emptyRequirement(),
    lengthMm: 6000,
    widthMm: 3000,
    areaM2: 18,
    maxHeightMm: 4000,
    openingCount: 2,
    styleIds: ['modern'],
    industryIds: ['lighting'],
    budgetTierId: 'mid',
    productSystemId: 'fs62',
    requiredFeatureIds: ['screen'],
    excludedZoneIds: ['storage'],
  };
  const direct = { ...candidate, code: 'Z', featureIds: ['screen'] };
  const shorter = { ...direct, specifications: { ...candidate.specifications, lengthMm: 5400, areaM2: 16.2 } };
  const pool = [
    { ...shorter, code: 'A', industryIds: ['lighting'] },
    { ...shorter, code: 'C', styleId: 'modern' },
    { ...shorter, code: 'B', styleId: 'modern' },
    {
      ...direct,
      code: 'D',
      specifications: { ...candidate.specifications, openingCount: 1 },
      industryIds: ['lighting'],
      budgetTierId: 'mid',
    },
    direct,
    {
      ...direct,
      code: 'X',
      zoneIds: ['storage'],
      specifications: { ...candidate.specifications, productSystemId: 'other', heightMm: 4500 },
    },
    { ...candidate, code: 'Y', specifications: { ...candidate.specifications, lengthMm: 9000, areaM2: 27 } },
  ];
  for (const locale of ['zh', 'en'] as const) {
    const { items, diagnostics, counts } = matchSchemes(pool, requirement, 'filtered', false, undefined, [], locale);
    assert.deepEqual(
      items.map(item => [item.code, item.matchType]),
      [
        ['Z', 'direct'],
        ['D', 'reference'],
        ['B', 'reference'],
      ],
    );
    assert.deepEqual(counts, { direct: 1, reference: 2, random: 0, total: 3 });
    assert.deepEqual(diagnostics.exclusions, {
      unverifiedChecklist: 0,
      incompleteAssets: 0,
      invalidData: 0,
      productSystem: 1,
      height: 1,
      tags: 2,
      dimensions: 1,
    });
    assert.ok(items.every(item => item.pendingConfirmations.length === 0));
    assert.deepEqual(items[0]?.reasons, [message(locale, 'reasonSize'), message(locale, 'reasonHeight')]);
    assert.deepEqual(
      items.map(item => item.preferenceMisses),
      [
        [message(locale, 'missStyle'), message(locale, 'missIndustry'), message(locale, 'missBudget')],
        [message(locale, 'missStyle')],
        [message(locale, 'missIndustry'), message(locale, 'missBudget')],
      ],
    );
    const length = message(locale, 'lengthShort');
    assert.deepEqual(
      items.map(item => item.differences),
      [
        [],
        [
          {
            field: 'openingCount',
            requested: message(locale, 'openingCount', { count: 2 }),
            actual: message(locale, 'openingCount', { count: 1 }),
            reason: message(locale, 'diffOpening'),
          },
        ],
        [
          { field: 'lengthMm', requested: `${length} 6 m`, actual: `${length} 5.4 m`, reason: message(locale, 'diffSize') },
          { field: 'areaM2', requested: '18 ㎡', actual: '16.2 ㎡', reason: message(locale, 'diffArea') },
        ],
      ],
    );
  }
});

test('random recommendations sample only ready candidates without replacement or input mutation', () => {
  for (const size of [0, 1, 2, 3, 20]) {
    const pool = Array.from({ length: size }, (_, index) => ({ ...candidate, code: `READY-${index}` }));
    const original = structuredClone(pool);
    const diagnostics = {
      reviewedPublished: size + 2,
      ready: size,
      exclusions: { unverifiedChecklist: 1, incompleteAssets: 1, invalidData: 0, productSystem: 0, height: 0, tags: 0, dimensions: 0 },
    };
    const result = matchSchemes(pool, emptyRequirement(), 'random', false, diagnostics);
    const expected = Math.min(size, 3);
    assert.equal(result.status, size ? 'matched' : 'no_match');
    assert.deepEqual(result.diagnostics, diagnostics);
    assert.deepEqual(result.counts, { direct: 0, reference: 0, random: expected, total: expected });
    assert.equal(new Set(result.items.map(item => item.code)).size, expected);
    for (const item of result.items) {
      assert.ok(original.some(ready => ready.code === item.code));
      assert.equal(item.matchType, 'random');
      assert.deepEqual(item.pendingConfirmations, [{ type: 'missing_field', message: message('zh', 'matchRandomPending') }]);
    }
    assert.deepEqual(pool, original);
  }
});

test('random recommendations reject both text and structured conditions', () => {
  assert.throws(() => matchSchemes([candidate], emptyRequirement(), 'random', true), { statusCode: 400 });
  assert.throws(() => matchSchemes([candidate], { ...emptyRequirement(), areaM2: 18 }, 'random', false), { statusCode: 400 });
  assert.equal(matchSchemes([candidate], emptyRequirement(), 'filtered', true).status, 'needs_clarification');
});

test('overlapping exclusions are counted independently and sorted by actual prevalence', () => {
  const requirement = { ...emptyRequirement(), productSystemId: 'fs62', maxHeightMm: 3000 };
  const candidates = [
    candidate,
    { ...candidate, code: 'BOOTH-2', specifications: { ...candidate.specifications, productSystemId: 'other' } },
    { ...candidate, code: 'BOOTH-3', specifications: { ...candidate.specifications, productSystemId: 'other', heightMm: 2500 } },
  ];
  const result = matchSchemes(candidates, requirement, 'filtered', false);
  assert.equal(result.status, 'no_match');
  assert.equal(result.diagnostics.exclusions.height, 2);
  assert.equal(result.diagnostics.exclusions.productSystem, 2);
  assert.equal(result.diagnostics.ready, 3);
  assert.match(result.reasons[1] ?? '', /产品体系不符：2 套/);
  assert.match(result.reasons[2] ?? '', /超过场馆限高：2 套/);
});

test('a combined empty result does not claim any single condition eliminated all schemes', () => {
  const requirement = { ...emptyRequirement(), productSystemId: 'fs62', maxHeightMm: 3000 };
  const candidates = [
    candidate,
    { ...candidate, code: 'BOOTH-2', specifications: { ...candidate.specifications, productSystemId: 'other', heightMm: 2500 } },
  ];
  const result = matchSchemes(candidates, requirement, 'filtered', false);
  assert.deepEqual([result.diagnostics.exclusions.productSystem, result.diagnostics.exclusions.height], [1, 1]);
  assert.ok(result.reasons[0]?.includes('条件组合'));
  assert.ok(result.reasons.every(reason => !reason.includes('均超过')));
});

test('pre-pool exclusions are retained alongside filtered candidate failures', () => {
  const requirement = { ...emptyRequirement(), maxHeightMm: 3000 };
  const result = matchSchemes([candidate], requirement, 'filtered', false, {
    reviewedPublished: 5,
    ready: 1,
    exclusions: { unverifiedChecklist: 3, incompleteAssets: 2, invalidData: 0, productSystem: 0, height: 0, tags: 0, dimensions: 0 },
  });
  assert.equal(result.diagnostics.exclusions.height, 1);
  assert.match(result.reasons[1] ?? '', /清单未核验：3 套/);
  assert.match(result.reasons[2] ?? '', /资产不完整：2 套/);
  assert.match(result.reasons[3] ?? '', /超过场馆限高：1 套/);
});

test('failed tag and dimension checks remain visible even when another hard condition also fails', () => {
  const requirement = { ...emptyRequirement(), maxHeightMm: 3000, lengthMm: 9000, requiredZoneIds: ['storage'] };
  const result = matchSchemes([candidate], requirement, 'filtered', false);
  assert.equal(result.status, 'no_match');
  assert.equal(result.diagnostics.exclusions.height, 1);
  assert.equal(result.diagnostics.exclusions.tags, 1);
  assert.equal(result.diagnostics.exclusions.dimensions, 1);
  assert.ok(result.reasons.some(reason => reason.includes('必选或禁用功能条件不符：1 套')));
});
