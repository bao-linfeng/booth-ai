import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { fs62BomRules as provider } from '../../src/modules/design/product-systems/fs62/bom-provider.js';
import { defaultFs62BomRules } from '../../src/modules/design/product-systems/fs62/bom-rules.js';
import { migrateSettings } from '../../src/modules/design/product-systems/fs62/migration.js';

// SHA-256 of each complete pre-provider result, including quantities, bases and notes.
const baseline = [
  'fd59e4bf81fae3887d9236dd72e80f38dfa35ab76a7a56835c2580ab9abe4e57',
  '1a82acf284b9d53f6203f46ec5300fdb8a67749825f04b27020177c21b89555b',
  '6d8a961c7034065f04c61649c322affe35722ff169daf9aa88ad628a2ee95b8c',
  '1458b5edb164a823a9f8d5e189e166212f001d00ce513d20a93a35f29dc76b3f',
  '5d453bfeed0d0554eddacbfe3a967fc309bd1ee25b993c725d733929e4efec65',
  '9684f9a805d831668512b05bd91fdfb77e0129b5e0c5f1be6d17276dc79ba63e',
  '14dd9d9da23fde18e4c8d7dfd431cc760930946326666fd5f67a486ba4246838',
  'ee11b0308a5108aa4bc465a3eac04bf62789dc1e24757b861aa7e5bcb14e4691',
  '4f0da16bb42244acdff615ab01481f2ae36a56f62fcfb5e8e55d23ae3cc44d3d',
  'bab55a116ca71ed07438cd071003e29848fad269b8dc12b5a531416c1a0892e2',
  '91592284d183c8e678dcc60618536e7386edce48e243456b08a87ba30b069653',
  'cc738e12f9cf9f67ec80485d80119a935adb645b689d3e10910ea834ee5e4af2',
];
const legacy = {
  deckMm: 15,
  longEdgeThresholdMm: 1984,
  columnCapExposureMm: 10,
  cornerGraphicExtensionMm: 58,
  archOutsideGraphicMm: 807.3,
  archInsideGraphicMm: 709.9,
  rules: [{ kind: 'review', per: 'plan', name: '现场固定、加固和用电配件按搭建条件另核。' }],
};
const input = { productSystemId: 'system', productSystemCode: 'fs62_fabric', version: 1 };
test('historical FS62 snapshots match all pre-provider cases including calculation bases and notes', () => {
  const rules = provider.parseSettings(legacy, 1);
  const cases = provider.getStandardCases();
  assert.equal(cases.length, baseline.length);
  for (const [index, c] of cases.entries()) {
    const { issues, metrics, engineVersion, ...bom } = rules.calculate({ ...input, layout: c.layout });
    assert.equal(createHash('sha256').update(JSON.stringify(bom)).digest('hex'), baseline[index], c.name);
    assert.deepEqual(
      issues.filter(i => i.severity === 'error').map(i => i.code),
      c.expectedErrorCodes ?? [],
    );
    assert.deepEqual(
      issues.map(i => i.message),
      bom.notes,
    );
    assert.equal(metrics?.heightMm, bom.heightMm);
    assert.ok(engineVersion);
  }
});
test('schema 1 uses frozen values, preserves explicit parameters and never mutates its source', () => {
  const raw = { ...legacy, deckMm: 22 };
  const original = structuredClone(raw);
  const expected = migrateSettings(raw, 1);
  const initial = defaultFs62BomRules.settings.columnSku;
  try {
    defaultFs62BomRules.settings.columnSku = 'FUTURE';
    const rules = provider.parseSettings(raw, 1);
    const copy = migrateSettings(raw, 1);
    assert.equal(copy.deckMm, 22);
    assert.equal(copy.columnSku, 'W3094');
    copy.frames.length = 0;
    assert.deepEqual(rules.serialize(), expected);
    assert.deepEqual(migrateSettings(raw, 1), expected);
    assert.deepEqual(raw, original);
  } finally {
    defaultFs62BomRules.settings.columnSku = initial;
  }
});
test('strict FS62 schemas reject missing steps, future versions and malformed snapshots with structured RuleIssues', () => {
  for (const [value, version] of [
    [legacy, 0],
    [legacy, 3],
    [legacy, 2],
    [{ ...legacy, deckMm: '15' }, 1],
    [{ ...legacy, frames: [] }, 1],
    [{ ...defaultFs62BomRules.settings, doors: null }, 2],
    [{ ...defaultFs62BomRules.settings, unknown: true }, 2],
  ] as const)
    assert.throws(() => provider.parseSettings(value, version), { reason: 'DESIGN_BOM_RULES_INVALID' });

  const capture = (value: unknown, version = 2) => {
    try {
      provider.parseSettings(value, version);
      assert.fail('Expected parseSettings to throw');
    } catch (error) {
      return error as { reason?: string; details?: { errors?: Array<{ code: string; path?: string; message: string; severity: string }> } };
    }
  };

  const invalidType = capture({ ...defaultFs62BomRules.settings, deckMm: 101, doors: null });
  assert.equal(invalidType.reason, 'DESIGN_BOM_RULES_INVALID');
  assert.deepEqual(
    invalidType.details?.errors?.map(e => [e.code, e.path]),
    [
      ['FS62_SCHEMA_INVALID', 'deckMm'],
      ['FS62_SCHEMA_INVALID', 'doors'],
    ],
  );

  const extraField = capture({ ...defaultFs62BomRules.settings, unknown: true });
  assert.equal(extraField.details?.errors?.[0]?.path, 'unknown');

  const emptyMaterialRuleSku = capture({
    ...defaultFs62BomRules.settings,
    rules: [{ kind: 'material', per: 'plan', name: '测试', sku: '', spec: '', quantity: 1, unit: '件' }],
  });
  assert.deepEqual(
    emptyMaterialRuleSku.details?.errors?.map(e => [e.code, e.path]),
    [['FS62_SCHEMA_INVALID', 'rules[0].sku']],
  );

  const invalidRuleKind = capture({
    ...defaultFs62BomRules.settings,
    rules: [{ kind: 'invalid', per: 'plan', name: '测试' }],
  });
  assert.deepEqual(
    invalidRuleKind.details?.errors?.map(e => [e.code, e.path]),
    [['FS62_SCHEMA_INVALID', 'rules[0].kind']],
  );

  const legacyError = capture({ ...legacy, deckMm: '15' }, 1);
  assert.deepEqual(
    legacyError.details?.errors?.map(e => [e.code, e.path]),
    [['FS62_SCHEMA_INVALID', 'deckMm']],
  );
});
test('validation stays separate from parsing and reports invalid references before calculation', () => {
  const settings = structuredClone(defaultFs62BomRules.settings);
  settings.frames.find(f => f.width === 496 && f.height === 496)!.enabled = false;
  const rules = provider.parseSettings(settings, 2);
  const { errors, warnings } = rules.validate();
  assert.ok(errors.some(e => e.code === 'FS62_FRAME_SPLIT_RULE_MISSING'));
  assert.ok(warnings.some(w => w.code === 'FS62_FRAME_DISABLED' && w.sku));
  assert.throws(() => rules.calculate({ ...input, layout: provider.getStandardCases()[0]!.layout }), {
    reason: 'DESIGN_BOM_RULES_INVALID',
  });
});
test('SKU extraction includes unique configured parts, extra rules and arch stock', () => {
  const settings = {
    ...defaultFs62BomRules.settings,
    rules: [{ kind: 'material', sku: 'EXTRA', quantity: 1, unit: '个', spec: '', name: '补件', per: 'wall' }],
  };
  const rules = provider.parseSettings(settings, 2);
  settings.rules[0]!.sku = 'OTHER';
  const skus = rules.extractReferencedSkus();
  assert.deepEqual([...new Set(skus)], skus);
  for (const sku of ['FS62-4Y992×496', 'EXTRA', 'FS62-AC0002', 'FS62-992x2480M', 'W3094', 'MCZ-02']) assert.ok(skus.includes(sku), sku);
  assert.ok(!skus.includes('') && !skus.includes('OTHER'));
  const layout = provider.getStandardCases()[0]!.layout;
  assert.throws(() => rules.calculate({ ...input, layout: { ...layout, width: -1 } }), { reason: 'DESIGN_BOM_RULES_INVALID' });
});
