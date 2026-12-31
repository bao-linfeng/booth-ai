import assert from 'node:assert/strict';
import test from 'node:test';
import { createRegistry } from '../../src/modules/design/product-systems/registry.js';
import { compare, compareMaterials } from '../../src/modules/design/bom-rules/comparison.js';
import { fs62BomRules } from '../../src/modules/design/product-systems/fs62/bom-provider.js';

test('product codes and aliases share a unique namespace', () => {
  const first = { code: 'first', dictionaryValues: ['first', 'alias'] };
  assert.equal(createRegistry([first]).lookup('alias'), first);
  for (const second of [
    { code: 'first', dictionaryValues: [] },
    { code: 'alias', dictionaryValues: [] },
    { code: 'two', dictionaryValues: ['alias'] },
    { code: 'two', dictionaryValues: ['first'] },
  ]) {
    assert.throws(() => createRegistry([first, second]), /duplicate/);
  }
});

test('comparison merges duplicate lines, ignores ordering and distinguishes basis, metric and review changes', () => {
  const rules = fs62BomRules.parseSettings(fs62BomRules.getDefaultSettings(), 2);
  const bom = rules.calculate({
    layout: fs62BomRules.getStandardCases()[0]!.layout,
    productSystemCode: 'fs62_fabric',
    productSystemId: 'test',
    version: 1,
  });
  const row = { ...bom.rows[0]!, unit: '㎡', qty: 0.1, basis: [] };
  const a = { ...bom, rows: [row, { ...row, qty: 0.2 }] };
  const b = { ...bom, rows: [{ ...row, qty: 0.3 }], issues: [...bom.issues].reverse() };
  assert.deepEqual(compare(a, b), []);
  const changed = {
    ...bom,
    metrics: { ...bom.metrics, heightMm: 0 },
    issues: [],
    rows: [{ ...row, qty: 0.31, spec: 'new', basis: [{ location: 'rear', rule: 'test', formula: 'x', qty: 0.31 }] }],
  };
  assert.deepEqual(
    compare(a, changed).map(d => d.kind),
    ['spec', 'quantity', 'basis', 'issues', 'metric'],
  );
  assert.deepEqual(
    compare(a, { ...b, rows: [{ ...row, location: 'another' }] })
      .map(d => d.kind)
      .sort(),
    ['added', 'removed'],
  );
});

test('comparison and material rows preserve fractional units like kg/L while rounding lengths to millimetres', () => {
  const base = { ruleVersion: 1, engineVersion: 'test', issues: [], rows: [] };
  const weight = { group: '辅材', name: '配重砂', sku: 'SAND-1', spec: '散装', unit: 'kg', location: '底座', qty: 1.25 };
  const paint = { group: '辅材', name: '涂料', sku: 'PAINT-1', spec: '白色', unit: 'L', location: '墙面', qty: 0.1 };
  const length = { group: '线材', name: '灯带', sku: 'LED-1', spec: '暖白', unit: '米', location: '顶边', qty: 1.00001 };
  const piece = { group: '立柱', name: '立柱', sku: 'W3094', spec: '2460', unit: '根', location: 'A', qty: 1 };

  const diff = compare(
    { ...base, rows: [weight, paint, { ...paint, qty: 0.2 }, length] },
    {
      ...base,
      rows: [
        { ...weight, qty: 1.5 },
        { ...paint, qty: 0.3 },
        { ...length, qty: 1.00002 },
      ],
    },
  );
  assert.deepEqual(diff, [{ kind: 'quantity', label: 'SAND-1 配重砂 底座', before: '1.25kg', after: '1.5kg' }]);

  const materials = compareMaterials(
    [weight, paint, { ...paint, qty: 0.2 }, length, piece, { ...piece, location: 'B' }],
    [{ ...weight, qty: 1.5 }, { ...paint, qty: 0.3 }, { ...length, qty: 1.00002 }, piece, { ...piece, spec: '2450' }],
  );
  const bySku = (sku: string) => materials.find(row => row.item.sku === sku);
  assert.equal(bySku('SAND-1')?.current, 1.25);
  assert.equal(bySku('SAND-1')?.draft, 1.5);
  assert.equal(bySku('SAND-1')?.delta, 0.25);
  assert.equal(bySku('PAINT-1')?.current, 0.3);
  assert.equal(bySku('PAINT-1')?.delta, 0);
  assert.equal(bySku('LED-1')?.delta, 0);
  const postA = materials.find(row => row.item.sku === 'W3094' && row.item.location === 'A' && row.item.spec === '2460');
  assert.deepEqual(
    postA?.sources.map(s => s.version),
    ['current', 'draft'],
  );
});
