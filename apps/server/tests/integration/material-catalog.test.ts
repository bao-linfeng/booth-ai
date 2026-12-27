import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { catalogWorkbook, importCatalog } from '../../src/modules/design-materials/catalog-workbook.js';
import { listMappings, readMappings, saveMapping, removeMapping } from '../../src/modules/design-materials/mappings.js';
import { projectTestPool } from '../helpers/project-fixtures.js';
import { promotionFixture } from '../helpers/promotion-fixture.js';

test(
  'catalog import validates rows, rechecks preview, preserves prices and tracks references by product system',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const { productSystemId: id } = await promotionFixture(pool);
    const initial = await listMappings(pool, id);
    const engineering = initial.references.find(r => r.label.startsWith('工程 BOM'))!;
    const missing = initial.pending.find(m => m.sku === engineering.sku)!;
    assert.ok(missing.sourceUnit);
    const currencies = ['CNY'];
    const template = await catalogWorkbook(pool, id, true, currencies);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(template as unknown as Parameters<typeof book.xlsx.load>[0]);
    const sheet = book.worksheets[0]!;
    const code = sheet.getCell('A2').text;
    const line = [code, '001', '型材', '00123', 'A', 'mm', '长度', '0.001', 'm', '85', 'CNY', '含税', '启用'];
    sheet.getRow(2).values = line;
    sheet.getRow(3).values = line;
    sheet.getRow(4).values = [...line];
    sheet.getCell('B4').value = 'wrong';
    sheet.getCell('H4').value = '1';
    const buffer = async () => Buffer.from(await book.xlsx.writeBuffer());
    const bad = await importCatalog(pool, id, await buffer(), currencies);
    assert.equal(bad.valid, false);
    assert.deepEqual(
      bad.results.map(r => [r.row, r.action]),
      [
        [2, '重复'],
        [3, '重复'],
        [4, '错误'],
      ],
    );
    await assert.rejects(importCatalog(pool, id, await buffer(), currencies, bad.hash), { reason: 'MATERIAL_PREVIEW_CHANGED' });
    assert.deepEqual(await readMappings(pool, id), []);
    sheet.getCell('B3').value = engineering.sku;
    sheet.getCell('J3').value = null;
    sheet.getCell('K3').value = null;
    sheet.getCell('L3').value = null;
    sheet.getRow(4).values = [];
    const file = await buffer();
    const preview = await importCatalog(pool, id, file, currencies);
    assert.equal(preview.valid, true);
    assert.ok((await importCatalog(pool, id, file, currencies, preview.hash)).committed);
    const items = await readMappings(pool, id);
    const profile = items.find(m => m.sku === '001')!;
    assert.equal(profile.referencePrice, '85.000000');
    assert.equal(profile.erpCode, '00123');
    assert.equal(items.find(m => m.sku === engineering.sku)?.referencePrice, null);
    assert.ok(!(await listMappings(pool, id)).pending.some(m => m.sku === engineering.sku));
    await assert.rejects(removeMapping(pool, { productSystemId: id, sku: engineering.sku }), { reason: 'MATERIAL_REFERENCED' });
    const exported = await catalogWorkbook(pool, id, false, currencies);
    const updates = await importCatalog(pool, id, exported, currencies);
    assert.deepEqual(
      updates.results.map(r => r.action),
      ['更新', '更新'],
    );
    const other = (
      await pool.query(
        "INSERT INTO dictionary_items(dictionary_id,item_value,item_label) SELECT dictionary_id,'other-system','Other' FROM dictionary_items WHERE id=$1 RETURNING id",
        [id],
      )
    ).rows[0].id;
    await saveMapping(pool, { ...profile, productSystemId: other, referencePrice: '12' }, currencies);
    assert.equal((await readMappings(pool, other))[0]?.referencePrice, '12.000000');
    assert.equal((await importCatalog(pool, other, file, currencies)).valid, false);
    await saveMapping(pool, { ...profile, productSystemId: id, enabled: false }, currencies);
    assert.deepEqual(await readMappings(pool, id, ['001']), []);
    await assert.rejects(importCatalog(pool, id, exported, currencies, updates.hash), { reason: 'MATERIAL_PREVIEW_CHANGED' });
  },
);
