import assert from 'node:assert/strict';
import test from 'node:test';
import { convertMaterials } from '../../src/modules/design-materials/materials.js';
import { lineAmount } from '../../src/modules/projects/quotation.js';

test('design materials retain every source and only use explicit mappings and units', () => {
  const row = { group: 'frame', name: ' Frame ', spec: '100 x 200 mm', qty: 2, unit: '件', location: 'rear', sku: 'A' };
  const rows = [row, { ...row, location: 'left' }, ...['mm', 'mm²', '?'].map(unit => ({ ...row, sku: 'B', qty: 2500, unit }))];
  const items = convertMaterials('version', rows, [{ sku: 'A', erpCode: 'ERP', productModel: 'M' }]);
  assert.deepEqual(
    items.map(i => [i.measurementKind, i.quantity, i.pricingUnit, i.erpCode]),
    [
      ['count', '4', '件', 'ERP'],
      ['length', '2.5', 'm', null],
      ['area', '0.0025', 'm²', null],
      [null, '2500', '', null],
    ],
  );
  const custom = convertMaterials('version', rows, [
    { sku: 'B', erpCode: 'B', productModel: 'P', sourceUnit: '?', measurementKind: 'length', factor: 0.01 },
  ]);
  assert.equal(custom[3]!.quantity, '25');
  assert.equal(custom[3]!.sourceUnit, '?');
  assert.equal(items[0]!.specificationMm, '100×200');
  assert.deepEqual(
    items.flatMap(i => i.sources),
    rows,
  );
  assert.equal(items[0]!.id, convertMaterials('version', rows, [])[0]!.id);
});

test('reference price uses the normalized quantity once and never becomes a formal price', () => {
  const row = { name: '原始型材', spec: '2500 mm', qty: 2500, unit: 'mm', sku: 'X' };
  const mapping = {
    sku: 'X',
    productName: '标准型材',
    erpCode: 'ERP',
    productModel: 'M',
    sourceUnit: 'mm',
    measurementKind: 'length' as const,
    factor: 0.001,
    defaultUnit: 'm',
    referencePrice: '85.000000',
    referenceCurrency: 'CNY',
    referencePriceBasis: 'included',
  };
  const item = convertMaterials('v1', [row, row], [mapping])[0]!;
  assert.equal(item.productName, row.name);
  assert.equal(item.sources.length, 2);
  assert.equal(item.sourceQuantity, 5000);
  assert.equal(item.quantity, '5');
  assert.equal(item.pricingUnit, 'm');
  assert.equal(item.referenceCurrency, 'CNY');
  assert.equal(item.referencePriceBasis, 'included');
  assert.equal(lineAmount(item.quantity, item.referencePrice!, 2), '425.00');
  assert.equal(item.unitPrice, null);
  assert.equal(lineAmount(item.quantity, '82', 2), '410.00');
  const meters = convertMaterials('v2', [{ ...row, qty: 5, unit: 'm' }], [mapping])[0]!;
  assert.equal(meters.quantity, '5');
  assert.equal(meters.referencePrice, item.referencePrice);
  mapping.referencePrice = '0';
  assert.equal(item.referencePrice, '85.000000');
  assert.equal(convertMaterials('v3', [row], [mapping])[0]!.referencePrice, '0');
  for (const change of [{ enabled: false }, { defaultUnit: 'm²' }, { referencePrice: null }, { referenceCurrency: null }]) {
    const line = convertMaterials('v3', [row], [{ ...mapping, ...change }])[0]!;
    assert.equal(line.referencePrice, null);
    assert.equal(line.referenceCurrency, null);
    if ('enabled' in change) assert.equal(line.erpCode, null);
  }
});

test('fractional pieces and incompatible units cannot silently adopt a catalog price', () => {
  const mapping = {
    sku: 'X',
    erpCode: 'ERP',
    productModel: 'M',
    sourceUnit: '件',
    measurementKind: 'count' as const,
    factor: 2,
    defaultUnit: '件',
    referencePrice: '10',
    referenceCurrency: 'CNY',
    referencePriceBasis: 'excluded',
  };
  const rows = ['件', 'm²', '?', '套'].map(unit => ({ name: '配件', spec: '', qty: unit === '套' ? 1 : 1.5, unit, sku: 'X' }));
  const lines = convertMaterials('v1', rows, [mapping]);
  assert.deepEqual(
    lines.map(i => i.measurementKind),
    [null, 'area', null, 'count'],
  );
  assert.ok(lines.every(i => i.referencePrice === null));
});
