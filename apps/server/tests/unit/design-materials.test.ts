import assert from 'node:assert/strict';
import test from 'node:test';
import { convertMaterials } from '../../src/modules/design-projects/materials.js';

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
  assert.equal(items[0]!.specificationMm, '100×200');
  assert.deepEqual(
    items.flatMap(i => i.sources),
    rows,
  );
  assert.equal(items[0]!.id, convertMaterials('version', rows, [])[0]!.id);
});
