import assert from 'node:assert/strict';
import test from 'node:test';
import { createRegistry } from '../../src/modules/design/product-systems/registry.js';
import { compare } from '../../src/modules/design/bom-rules/comparison.js';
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
    metrics: { heightMm: 0 },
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
