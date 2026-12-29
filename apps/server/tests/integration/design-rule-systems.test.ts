import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Ajv } from 'ajv';
import { listDesignBomVersions } from '../../src/modules/design/bom/bom-versions.js';
import { locked } from '../../src/modules/design/bom-rules/repository.js';
import { loadCalculator, ruleService } from '../../src/modules/design/bom-rules/service.js';
import { fs62 } from '../../src/modules/design/product-systems/fs62/index.js';
import { listSystems, systemByCode } from '../../src/modules/design/product-systems/index.js';
import { createRegistry } from '../../src/modules/design/product-systems/registry.js';
import type { ProductSystemProvider } from '../../src/modules/design/product-systems/types.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

const layout = { width: 3000, depth: 3000, height: 2500, walls: [], columns: [], doors: [], fixtures: [] };
const settingsSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['packs'],
  properties: { packs: { type: 'integer', minimum: 1 } },
};
const matches = new Ajv().compile<{ packs: number }>(settingsSchema);
const packs: ProductSystemProvider = {
  code: 'pack_test',
  dictionaryValues: ['legacy_packs'],
  bomRules: {
    engineVersion: 'test-engine',
    schemaVersion: 7,
    settingsSchema,
    getDefaultSettings: () => ({ packs: 2 }),
    getStandardCases: () => [{ id: 'packs-only', name: 'Sample packs', layout }],
    parseSettings(raw, schemaVersion) {
      if (schemaVersion !== 7 || !matches(raw)) throw new Error('Invalid packs settings');
      const { packs: qty } = raw;
      return {
        validate: () => ({ errors: [], warnings: [] }),
        extractReferencedSkus: () => ['TEST-PACK'],
        serialize: () => ({ packs: qty }),
        calculate(input) {
          assert.equal(input.productSystemCode, 'pack_test');
          return {
            engineVersion: 'test-engine',
            ruleVersion: input.version,
            issues: [],
            metrics: { packs: qty },
            rows: [{ group: 'Test', name: 'Pack', sku: 'TEST-PACK', spec: 'box', unit: 'pcs', location: 'floor', qty }],
          };
        },
      };
    },
  },
};

test(
  'isolated providers lock their own dictionary item, bind cases and reject foreign samples',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const providers = createRegistry([fs62, packs]);
    const admin = randomUUID(),
      owner = randomUUID(),
      designId = randomUUID(),
      bomId = randomUUID();
    await pool.query("INSERT INTO admins(id,external_user_id,username) VALUES($1,1,'operator')", [admin]);
    await pool.query("INSERT INTO users(id,external_user_id,username) VALUES($1,1,'owner')", [owner]);
    const addItem = (value: string) =>
      pool.query(
        `INSERT INTO dictionary_items(dictionary_id,item_value,item_label)
    SELECT id,$1,$1 FROM dictionaries WHERE code='product_system'`,
        [value],
      );
    await addItem('legacy_packs');
    await addItem('unregistered_test');
    const systems = await listSystems(pool, providers);
    assert.equal(systems.find(item => item.productSystemCode === 'unregistered_test')?.capabilities.bomRules, false);
    for (const code of ['unregistered_test', 'legacy_packs']) {
      await assert.rejects(systemByCode(pool, code, providers), { reason: 'DESIGN_PRODUCT_SYSTEM_UNSUPPORTED' });
    }
    const system = await systemByCode(pool, packs.code, providers);
    const fabric = await systemByCode(pool, fs62.code, providers);
    const service = ruleService(pool, system),
      other = ruleService(pool, fabric);
    const info = systems.find(item => item.id === system.id);
    assert.equal(info?.initialized, false);
    assert.equal(info?.schemaVersion, 7);
    assert.deepEqual(info?.cases, [{ id: 'packs-only', name: 'Sample packs' }]);
    await assert.rejects(loadCalculator(pool, system), { reason: 'DESIGN_BOM_RULES_UNINITIALIZED' });
    assert.deepEqual(await service.history(), []);

    await locked(pool, system.id, async () => {
      const lock = 'SELECT id FROM dictionary_items WHERE id=$1 FOR NO KEY UPDATE NOWAIT';
      await assert.rejects(pool.query(lock, [system.id]), { code: '55P03' });
      assert.equal((await pool.query(lock, [fabric.id])).rowCount, 1);
    });
    await Promise.all([service.initialize(admin), service.initialize(admin)]);
    assert.equal((await service.history()).length, 1);
    assert.deepEqual((await service.current(1)).settings, { packs: 2 });
    const historical = await other.current(1);
    const fabricDraft = await other.save({ expectedVersion: 2, expectedRevision: 0 }, admin, 1);
    assert.deepEqual(fabricDraft.settings, historical.settings);
    assert.equal(fabricDraft.schemaVersion, 2);
    const fabricLock = { expectedVersion: 2, expectedRevision: fabricDraft.revision };
    const missing = await other.validate(fabricLock);
    const column = missing.warnings.find(issue => issue.path === 'columnSku');
    assert.equal(column?.code, 'MATERIAL_MISSING');
    await pool.query(
      `INSERT INTO design_material_mappings(product_system_id,sku,erp_code,product_model,source_unit,measurement_kind,factor,default_unit,enabled)
       VALUES($1,$2,'COLUMN','New','个','count',1,'个',true),($3,$2,'COLUMN','Other','根','count',1,'根',false)`,
      [fabric.id, column!.sku, system.id],
    );
    const mismatched = await other.validate(fabricLock);
    assert.ok(mismatched.warnings.some(issue => issue.path === 'columnSku' && issue.code === 'MATERIAL_UNIT_MISMATCH'));
    await pool.query('UPDATE design_material_mappings SET enabled=false WHERE product_system_id=$1', [fabric.id]);
    const disabled = await other.validate(fabricLock);
    assert.ok(disabled.warnings.some(issue => issue.path === 'columnSku' && issue.code === 'MATERIAL_DISABLED'));
    await assert.rejects(other.publish({ ...fabricLock, reviewToken: mismatched.reviewToken }, admin), { reason: 'REVISION_CONFLICT' });
    const first = { expectedVersion: 1, expectedRevision: 0 };
    await assert.rejects(service.save(first, admin, { settings: historical.settings, description: '' }), /Invalid packs settings/);
    const draft = await service.save(first, admin, { settings: { packs: 5 }, description: 'Updated packs' });
    await service.initialize(admin);
    assert.deepEqual(await service.draft(), draft);
    await assert.rejects(service.discard(first), { reason: 'REVISION_CONFLICT' });
    const expected = { ...first, expectedRevision: draft.revision };
    const sample = await service.simulate({ ...expected, source: 'case', id: 'packs-only' });
    assert.deepEqual(sample.current, (await loadCalculator(pool, system)).calculate(layout));
    assert.equal(sample.draft.rows[0]?.qty, 5);
    assert.equal(sample.differences[0]?.kind, 'quantity');
    assert.equal(sample.materials[0]?.current, 2);
    assert.equal(sample.materials[0]?.draft, 5);
    assert.equal(sample.materials[0]?.delta, 3);
    await pool.query('INSERT INTO design_records(id,user_id,layout,product_system_id) VALUES($1,$2,$3,$4)', [
      designId,
      owner,
      layout,
      fabric.id,
    ]);
    await pool.query(
      `INSERT INTO design_bom_versions(id,design_id,revision,name,layout,bom,content_hash)
    VALUES($1,$2,1,'Other system',$3,'{}','test')`,
      [bomId, designId, layout],
    );
    for (const [source, id] of [
      ['case', '1'],
      ['design', designId],
      ['bom', bomId],
    ] as const) {
      await assert.rejects(service.simulate({ ...expected, source, id }), { reason: 'RESOURCE_NOT_FOUND' });
    }
    const validation = await service.validate(expected);
    assert.equal(validation.warnings[0]?.sourceId, 'packs-only');
    await assert.rejects(service.publish({ ...expected, reviewToken: 'stale' }, admin), { reason: 'REVISION_CONFLICT' });
    await service.publish({ ...expected, reviewToken: validation.reviewToken }, admin);
    assert.deepEqual((await loadCalculator(pool, system)).calculate(layout), sample.draft);
    const packDesignId = randomUUID();
    await pool.query('INSERT INTO design_records(id,user_id,layout,product_system_id) VALUES($1,$2,$3,$4)', [
      packDesignId,
      owner,
      layout,
      system.id,
    ]);
    await pool.query(
      `INSERT INTO design_bom_versions(id,design_id,revision,name,layout,bom,content_hash)
    VALUES($1,$2,1,'Pack BOM',$3,$4,'pack-hash')`,
      [randomUUID(), packDesignId, layout, sample.draft],
    );
    const packVersions = await listDesignBomVersions(pool, { productSystemId: system.id });
    assert.equal(packVersions.total, 1);
    assert.equal(packVersions.items[0]?.frames, null);
    assert.equal(packVersions.items[0]?.fixtures, null);
    assert.equal(packVersions.items[0]?.area, null);
    assert.deepEqual(packVersions.items[0]?.metrics, { packs: 5 });
    assert.equal(await service.draft(), null);
    const archived = await pool.query(
      `SELECT schema_version, referenced_skus, publication_review
    FROM design_bom_rule_versions WHERE product_system_id=$1 AND version=2`,
      [system.id],
    );
    assert.deepEqual(archived.rows[0].referenced_skus, ['TEST-PACK']);
    assert.equal(archived.rows[0].publication_review.revision, draft.revision);
    assert.equal(archived.rows[0].schema_version, 7);
    assert.deepEqual((await service.current(2)).settings, { packs: 5 });
    assert.notDeepEqual((await other.current(2)).settings, { packs: 5 });
    const restored = await service.save({ expectedVersion: 2, expectedRevision: 0 }, admin, 1);
    assert.deepEqual(restored.settings, { packs: 2 });
    await service.discard({ expectedVersion: 2, expectedRevision: restored.revision });
    assert.deepEqual(await other.draft(), fabricDraft);
    assert.deepEqual(await other.current(1), historical);
    const original = await pool.query(
      'SELECT schema_version, settings FROM design_bom_rule_versions WHERE product_system_id=$1 AND version=1',
      [fabric.id],
    );
    assert.equal(original.rows[0].schema_version, 1);
    assert.equal(original.rows[0].settings.frames, undefined);
    await addItem(packs.code);
    const conflicted = await listSystems(pool, providers);
    assert.equal(conflicted.filter(item => item.productSystemCode === packs.code).length, 2);
    assert.equal(conflicted.filter(item => item.productSystemCode === fs62.code).length, 1);
    await assert.rejects(systemByCode(pool, packs.code, providers), { reason: 'DESIGN_PRODUCT_SYSTEM_CONFLICT' });
  },
);
