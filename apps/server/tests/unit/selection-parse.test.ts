import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyRequirement, validateRequirement, type Catalog } from '../../src/modules/match/domain.js';
import { parseRequirement } from '../../src/modules/match/requirements/parse.js';

const catalog: Catalog = {
  boothSpaces: [],
  openingCounts: [
    { id: '1', label: '1面开口' },
    { id: '2', label: '2面开口' },
    { id: '3', label: '3面开口' },
    { id: '4', label: '4面开口（岛式）' },
  ],
  productSystems: [],
  styles: [
    { id: 'modern', label: '现代简约' },
    { id: 'tech', label: '科技感' },
  ],
  industries: [],
  budgetTiers: [],
  zones: [{ id: 'storage', label: '储藏间' }],
  features: [],
};

test('text overrides form dimensions and replaces the entire style selection while deriving area', () => {
  const form = { ...emptyRequirement(), lengthMm: 6000, widthMm: 3000, areaM2: 18, styleIds: ['modern'] };
  const result = parseRequirement('长9米，科技感', form, catalog);
  assert.equal(result.status, 'ready');
  assert.equal(result.requirement.lengthMm, 9000);
  assert.equal(result.requirement.widthMm, 3000);
  assert.equal(result.requirement.areaM2, 27);
  assert.deepEqual(result.requirement.styleIds, ['tech']);
  assert.equal(result.fieldSources.areaM2?.source, 'derived');
  assert.ok(result.overrides.some(override => override.field === 'lengthMm' && override.previousValue === 6000 && override.value === 9000));
  assert.ok(result.overrides.some(override => override.field === 'styleIds' && JSON.stringify(override.value) === '["tech"]'));
});

test('the built-in meeting space example matches without clarifying the enumeration comma', () => {
  const result = parseRequirement('长6米、宽3米，现代简约风格，需要洽谈区', emptyRequirement(), {
    ...catalog,
    zones: [{ id: 'talk', label: '洽谈区' }],
  });
  assert.deepEqual(result.unhandledText, []);
  assert.equal(result.status, 'ready');
  assert.equal(result.requirement.areaM2, 18);
  assert.deepEqual(result.requirement.styleIds, ['modern']);
  assert.deepEqual(result.requirement.zoneIds, ['talk']);
});

test('ambiguity and entirely unknown text each get one distinct clarification', () => {
  const ambiguous = parseRequirement('6×3', emptyRequirement(), catalog);
  assert.equal(ambiguous.status, 'needs_clarification');
  assert.ok(ambiguous.clarifications.some(item => item.field === 'lengthMm'));
  const unknown = parseRequirement('需要奇特舞台', emptyRequirement(), catalog);
  assert.equal(unknown.status, 'needs_clarification');
  assert.deepEqual(
    unknown.clarifications.map(item => item.field),
    ['text'],
  );
  assert.deepEqual(unknown.unhandledText, ['需要奇特舞台']);
  const partial = parseRequirement('长宽 6×3，灯光要有科技感', emptyRequirement(), { ...catalog, styles: [] });
  assert.deepEqual(
    partial.clarifications.map(item => item.field),
    ['text'],
  );
  assert.notEqual(partial.clarifications[0]!.question, unknown.clarifications[0]!.question);
  assert.deepEqual(partial.unhandledText, ['灯光要有科技感']);
  assert.equal(partial.requirement.areaM2, 18);
  const withForm = parseRequirement('灯光要有科技感', { ...emptyRequirement(), widthMm: 3000 }, { ...catalog, styles: [] });
  assert.deepEqual(withForm.clarifications, partial.clarifications);
  assert.equal(parseRequirement('一个展台', emptyRequirement(), catalog).status, 'needs_clarification');
});

test('dimension pairs labelled length-then-width are assigned in order', () => {
  for (const [text, lengthMm, widthMm] of [
    ['长宽 6*3', 6000, 3000],
    ['长×宽：6×3米', 6000, 3000],
    ['展位长宽为9x4.5m', 9000, 4500],
    ['长宽 6000*3000', 6000, 3000],
    ['长宽 600*300厘米', 6000, 3000],
    ['length x width 6x3m', 6000, 3000],
  ] as const) {
    const result = parseRequirement(text, emptyRequirement(), catalog);
    assert.equal(result.status, 'ready', text);
    assert.deepEqual(
      [result.requirement.lengthMm, result.requirement.widthMm, result.requirement.areaM2],
      [lengthMm, widthMm, (lengthMm * widthMm) / 1e6],
      text,
    );
    assert.deepEqual(result.unhandledText, [], text);
    assert.equal(result.fieldSources.lengthMm?.evidence, text.trim());
  }
  // “宽 6米”不能被单项尺寸规则误认成宽度
  assert.equal(parseRequirement('长宽 6米*3米', emptyRequirement(), catalog).requirement.widthMm, 3000);
});

test('dimension pairs that cannot be read reliably still ask for confirmation', () => {
  const unitless = parseRequirement('长宽 600*300', emptyRequirement(), catalog);
  assert.equal(unitless.requirement.lengthMm, null);
  assert.ok(unitless.clarifications.some(item => item.field === 'lengthMm'));
  const conflict = parseRequirement('长宽 6*3，长9米', emptyRequirement(), catalog);
  assert.equal(conflict.status, 'needs_clarification');
  assert.ok(conflict.clarifications.some(item => item.field === 'lengthMm'));
  // 只写“长宽”却给出三个数，第三个数含义不明
  const extra = parseRequirement('长宽 6*3*4', emptyRequirement(), catalog);
  assert.ok(extra.clarifications.some(item => item.field === 'lengthMm'));
});

test('length-width-height triples select the matching booth space', () => {
  const spaces = { ...catalog, boothSpaces: [{ id: 'space-634', label: '6 × 3 × 4 m', lengthMm: 6000, widthMm: 3000, heightMm: 4000 }] };
  const matched = parseRequirement('长宽高 6*3*4', emptyRequirement(), spaces);
  assert.equal(matched.status, 'ready');
  assert.equal(matched.requirement.boothSpaceId, 'space-634');
  assert.equal(matched.requirement.maxHeightMm, null);
  const missing = parseRequirement('长宽高 6*3*5', emptyRequirement(), spaces);
  assert.equal(missing.requirement.boothSpaceId, null);
  assert.equal(missing.requirement.lengthMm, 6000);
  assert.ok(missing.clarifications.some(item => item.field === 'boothSpaceId'));
});

test('strong requirements are preserved separately from soft preferences', () => {
  const result = parseRequirement('必须有储藏间', emptyRequirement(), catalog);
  assert.deepEqual(result.requirement.requiredZoneIds, ['storage']);
  assert.deepEqual(result.requirement.zoneIds, []);
  assert.equal(result.status, 'ready');
});

test('opening count is parsed without adding an opening direction field', () => {
  const result = parseRequirement('两面开口', emptyRequirement(), catalog);
  assert.equal(result.status, 'ready');
  assert.equal(result.requirement.openingCount, 2);
  assert.equal(Object.keys(result.requirement).includes('openSides'), false);
});

test('areas use exact square millimetres for input, derived dimensions and conflicts', () => {
  for (const areaM2 of [0.000001, 18.1, 18.000001, 999999.999999, 1000000]) {
    const result = parseRequirement(`面积${areaM2}平方米`, emptyRequirement(), catalog);
    assert.equal(result.status, 'ready');
    assert.equal(validateRequirement(result.requirement, catalog).areaM2, areaM2);
  }
  const dimensions = parseRequirement('长宽1.001×3.621，面积3.624621㎡', emptyRequirement(), catalog);
  assert.equal(dimensions.status, 'ready');
  assert.equal(dimensions.requirement.areaM2, 3.624621);
  const conflict = parseRequirement('长宽 5*3.62，面积18.100001平方米', emptyRequirement(), catalog);
  assert.equal(conflict.requirement.areaM2, 18.1);
  assert.deepEqual(
    conflict.clarifications.map(item => item.field),
    ['areaM2'],
  );
  for (const areaM2 of [-1, 0, 1000001, 18.1000001]) {
    const result = parseRequirement(`面积${areaM2}平方米`, emptyRequirement(), catalog);
    assert.equal(result.requirement.areaM2, null);
    assert.deepEqual(
      result.clarifications.map(item => item.field),
      ['areaM2'],
    );
    assert.throws(() => validateRequirement({ ...emptyRequirement(), areaM2 }, catalog), { statusCode: 400 });
  }
});

test('required/excluded tag conflicts retain their text sources and can be corrected with the original form', () => {
  const options = { ...catalog, features: [{ id: 'led', label: '灯箱' }], budgetTiers: [{ id: 'low', label: '低预算' }] };
  const form = { ...emptyRequirement(), lengthMm: 6000, widthMm: 3000, areaM2: 18, budgetTierId: 'low' };
  for (const [label, id, required, excluded] of [
    ['储藏间', 'storage', 'requiredZoneIds', 'excludedZoneIds'],
    ['灯箱', 'led', 'requiredFeatureIds', 'excludedFeatureIds'],
  ] as const) {
    const conflict = parseRequirement(`必须${label}，不要${label}`, form, options);
    assert.deepEqual(
      conflict.clarifications.map(item => item.field),
      ['keywords'],
    );
    assert.equal(conflict.fieldSources[required]?.source, 'text');
    assert.equal(conflict.fieldSources[excluded]?.source, 'text');
    assert.throws(() => validateRequirement(conflict.requirement, options), { statusCode: 400 });
    const corrected = parseRequirement(`不要${label}`, form, options);
    assert.equal(corrected.status, 'ready');
    assert.deepEqual(validateRequirement(corrected.requirement, options), { ...form, [excluded]: [id] });
  }
});
