import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderImages } from '../helpers/render-images.js';
import { processDesignModelJob } from '../../src/modules/design/models/model-jobs.js';
import { fs62Renderer } from '../../src/modules/design/product-systems/fs62/model.js';
import type { RenderConfig } from '../../src/modules/design/models/types.js';
import { rendererConfig } from '../../src/config.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { transaction } from '../../src/infra/database.js';
import { prepareAssets } from '../../src/modules/design/records/assets.js';
import { promote } from '../../src/modules/design-promotion/service.js';
import { listMappings, saveMapping, removeMapping } from '../../src/modules/design-materials/mappings.js';
import { getBom } from '../../src/modules/schemes/bom/repository.js';
import { updateBomItems } from '../../src/modules/schemes/bom/items.js';
import { projectTestPool, seedRenderAssets } from '../helpers/project-fixtures.js';
import { promotionFixture } from '../helpers/promotion-fixture.js';

function glb() {
  const json = JSON.stringify({
    asset: { version: '2.0' },
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [] }],
    buffers: [{ byteLength: 4 }],
  });
  const length = Math.ceil(json.length / 4) * 4;
  const buffer = Buffer.alloc(length + 32);
  buffer.write('glTF');
  buffer.writeUInt32LE(2, 4);
  buffer.writeUInt32LE(buffer.length, 8);
  buffer.writeUInt32LE(length, 12);
  buffer.write('JSON' + json.padEnd(length), 16);
  buffer.writeUInt32LE(4, length + 20);
  buffer.write('BIN', length + 24);
  return buffer;
}
test(
  'design promotion adopts verified files atomically, rejects conflicts and replays one draft',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'white' } })
      .png()
      .toBuffer();
    const fixture = await promotionFixture(pool, true, 'data:image/png;base64,' + png.toString('base64'));
    const { adminId, productSystemId } = fixture;
    const input = { ...fixture.input, authorizationBasis: 'confirmed', authorizedScope: 'GLB and images, public and editable' };
    const config = rendererConfig({});
    const files = new Map<string, Buffer>();
    const source = new Map<string, Buffer>();
    let failure = 'copy';
    const storage = {
      async getBuffer(key: string) {
        if (key.startsWith('design-assets/')) return source.get(key)!;
        if (key.startsWith('scheme-promotions/')) return files.get(key)!;
        return key.endsWith('.png') ? png : glb();
      },
      async putBuffer(key: string, body: Uint8Array) {
        if (key.startsWith('design-assets/')) {
          source.set(key, Buffer.from(body));
          return;
        }
        files.set(key, Buffer.from(body));
        if (failure === 'copy') throw new Error();
        if (failure === 'edit') {
          failure = '';
          await pool.query('UPDATE design_records SET revision=revision+1 WHERE id=$1', [input.designId]);
        }
      },
      async deleteObject(key: string) {
        files.delete(key);
      },
    };
    const prepared = await prepareAssets(pool, storage, input.designId, fixture.draft);
    await transaction(pool, async db => {
      await prepared.commit(db, 1);
      await db.query('UPDATE design_records SET draft=$2 WHERE id=$1', [input.designId, prepared.data]);
    });
    const run = (request = input) => promote(pool, storage, config, adminId, request);
    await assert.rejects(run({ ...input, authorizedScope: '' }), { reason: 'DESIGN_PROMOTION_AUTH_REQUIRED' });
    await assert.rejects(run(), { reason: 'DESIGN_PROMOTION_ASSET_INVALID' });
    assert.equal(files.size, 0);
    failure = '';
    await pool.query('ALTER TABLE design_promotions ADD CHECK (scheme_code IS NULL)');
    await assert.rejects(run(), { code: '23514' });
    await pool.query('ALTER TABLE design_promotions DROP CONSTRAINT design_promotions_scheme_code_check');
    assert.equal(files.size, 0);
    assert.equal((await pool.query('SELECT * FROM schemes WHERE source_design_id=$1', [input.designId])).rowCount, 0);
    const origin = fixture.version.bom.rows.find(row => row.sku && row.unit === '片')!;
    const archive = {
      productSystemId,
      sku: origin.sku,
      productModel: 'panel',
      erpCode: 'ERP-01',
      measurementKind: 'count' as const,
      sourceUnit: '片',
      factor: 1,
      defaultUnit: '片',
      referencePrice: '25',
      referenceCurrency: 'CNY',
      referencePriceBasis: 'included',
    };
    await saveMapping(pool, archive, ['CNY']);
    const receipt = await run();
    assert.equal(receipt.status, 'completed');
    assert.deepEqual(await run(), receipt);
    await assert.rejects(run({ ...input, authorizedScope: 'changed' }), { reason: 'DESIGN_PROMOTION_CONFLICT' });
    assert.equal(files.size, 5);
    const result = await pool.query(
      `SELECT s.publish_status,b.status,t.source_design_revision,s.area_sqm::float8 AS area,
 (SELECT count(*)::int FROM scheme_baseline_assets a WHERE a.scheme_id=s.id) AS assets,
 (SELECT count(*)::int FROM scheme_bom_items i WHERE i.bom_id=b.id) AS items
 FROM schemes s JOIN scheme_boms b ON b.scheme_id=s.id JOIN scheme_design_templates t ON t.scheme_id=s.id WHERE s.source_design_id=$1`,
      [input.designId],
    );
    assert.equal(result.rowCount, 1);
    assert.ok(result.rows[0].items > 0);
    assert.deepEqual(result.rows[0], {
      publish_status: 'draft',
      status: 'pending_verification',
      source_design_revision: 1,
      area: 9,
      assets: 5,
      items: result.rows[0].items,
    });
    if (receipt.status !== 'completed') throw new Error('Promotion failed');
    const bom = (await getBom(pool, receipt.schemeCode))!;
    const row = bom.items.find(item => item.materialSku === archive.sku)!;
    assert.equal(row.productSystemId, productSystemId);
    assert.equal(row.referencePrice, '25.000000');
    assert.equal(row.unitPrice, null);
    assert.equal(row.defaultUnit, '片');
    const profile = {
      ...archive,
      sku: 'LENGTH-PART',
      sourceUnit: 'mm',
      measurementKind: 'length' as const,
      factor: 0.001,
      defaultUnit: 'm',
      referencePrice: '85',
    };
    await saveMapping(pool, profile, ['CNY']);
    const selection = { sku: profile.sku, productSystemId };
    const changes = bom.items.map(item =>
      item === row
        ? {
            ...item,
            selectMaterial: selection,
            sourceQuantity: '5000',
            sourceUnit: 'mm',
            measurementKind: 'length' as const,
            unitPrice: '82',
            totalPrice: '410',
          }
        : item,
    );
    await assert.rejects(
      updateBomItems(
        pool,
        adminId,
        receipt.schemeCode,
        bom.revision,
        'wrong system',
        changes.map(item => ({ ...item, selectMaterial: { ...selection, productSystemId: randomUUID() } })),
      ),
      { reason: 'BOM_MATERIAL_INVALID' },
    );
    const updated = await updateBomItems(pool, adminId, receipt.schemeCode, bom.revision, 'selected profile', changes);
    const selected = updated.items.find(item => item.id === row.id)!;
    assert.deepEqual(
      [selected.quantity, selected.unitPrice, selected.referencePrice, selected.totalPrice],
      ['5.000000', '82.000000', '85.000000', '410.000000'],
    );
    await saveMapping(pool, { ...profile, enabled: false, referencePrice: '99' }, ['CNY']);
    await assert.rejects(updateBomItems(pool, adminId, receipt.schemeCode, updated.revision, 'disabled profile', changes), {
      reason: 'BOM_MATERIAL_INVALID',
    });
    const retained = await updateBomItems(pool, adminId, receipt.schemeCode, updated.revision, 'preserve snapshot', updated.items);
    assert.equal(retained.items.find(item => item.id === row.id)?.referencePrice, '85.000000');
    await assert.rejects(removeMapping(pool, profile), { reason: 'MATERIAL_REFERENCED' });
    failure = 'edit';
    await assert.rejects(run({ ...input, requestKey: randomUUID() }), { reason: 'DESIGN_RECORD_CONFLICT' });
    assert.equal(files.size, 5);
    assert.equal((await pool.query('SELECT * FROM design_promotion_files')).rowCount, 0);
    source.clear();
    assert.deepEqual(await run(), receipt);
    const mapping = {
      productSystemId,
      sku: 'part',
      productModel: 'profile',
      erpCode: 'ERP',
      measurementKind: 'length' as const,
      sourceUnit: 'roll',
      factor: 3,
    };
    await saveMapping(pool, mapping);
    assert.equal((await listMappings(pool, productSystemId)).items.find(item => item.sku === mapping.sku)?.factor, 3);
    await removeMapping(pool, mapping);
    assert.ok(!(await listMappings(pool, productSystemId)).items.some(item => item.sku === mapping.sku));
  },
);

test(
  'automatic promotion uses one new render, verifies stored bytes and adopts three pairs and three drafts',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const fixture = await promotionFixture(pool);
    const request = { ...fixture.input, authorizationBasis: 'confirmed', authorizedScope: 'public', supplements: true };
    const config = { ...rendererConfig({}), enabled: true, bridgeUrl: '', assetsDirectory: '.', blenderExecutable: 'blender' };
    const objects = new Map<string, Buffer>([['structure.glb', glb()]]);
    const storage = {
      getBuffer: async (key: string) => objects.get(key)!,
      putBuffer: async (key: string, body: Uint8Array) => {
        objects.set(key, Buffer.from(body));
      },
      deleteObject: async (key: string) => {
        objects.delete(key);
      },
      signDownload: async (key: string) => key,
    };
    const run = () => promote(pool, storage, config, fixture.adminId, request);
    await pool.query("DELETE FROM design_renderer_assets WHERE asset_key='scene'");
    await assert.rejects(run(), {
      statusCode: 409,
      reason: 'DESIGN_PROMOTION_RENDER_ASSETS_MISSING',
      details: { missingAssets: ['scene'] },
    });
    await pool.query("DELETE FROM design_renderer_assets WHERE asset_key='parts-library'");
    await assert.rejects(run(), {
      reason: 'DESIGN_PROMOTION_RENDER_ASSETS_MISSING',
      details: { missingAssets: ['scene', 'parts-library'] },
    });
    await seedRenderAssets(pool);
    await assert.rejects(promote(pool, storage, { ...config, enabled: false }, fixture.adminId, request), {
      statusCode: 409,
      reason: 'DESIGN_PROMOTION_RENDERER_UNAVAILABLE',
    });
    const pending = await run();
    assert.equal(pending.status, 'rendering');
    assert.notEqual(pending.fullModelJobId, request.fullModelJobId);
    assert.deepEqual(await run(), pending);
    t.mock.method(fs62Renderer, 'render', async (_db: unknown, _storage: unknown, execution: RenderConfig, _job: unknown, work: string) => {
      await writeFile(join(work, 'model.glb'), glb());
      await renderImages(work, execution.executionId!);
    });
    const statuses: string[] = [];
    await processDesignModelJob(pool, storage, config, pending.fullModelJobId, async (_, status) => {
      statuses.push(status);
    });
    assert.deepEqual(statuses, ['running', 'succeeded']);
    const key = [...objects.keys()].find(key => key.endsWith('/right-mask.png'))!;
    const original = objects.get(key)!;
    objects.set(key, objects.get(key.replace('right-mask', 'right'))!);
    await assert.rejects(run(), { reason: 'DESIGN_PROMOTION_ASSET_INVALID' });
    objects.set(key, original);
    const receipt = await run();
    assert.equal(receipt.status, 'completed');
    assert.deepEqual(await run(), receipt);
    const batch = (await pool.query('SELECT * FROM scheme_render_batches WHERE design_id=$1', [request.designId])).rows[0];
    assert.equal(batch.manifest.jobId, pending.fullModelJobId);
    assert.equal(batch.manifest.designRevision, 1);
    const pairs = await pool.query(
      "SELECT m.id FROM scheme_assets m JOIN scheme_assets r ON m.related_asset_id=r.id AND m.sort_order=r.sort_order AND r.type='rendering' AND m.scheme_id=r.scheme_id WHERE m.type='mask' AND m.scheme_id=$1",
      [batch.scheme_id],
    );
    assert.equal(pairs.rowCount, 3);
    assert.equal((await pool.query("SELECT id FROM scheme_assets WHERE scheme_id=$1 AND type='drawing'", [batch.scheme_id])).rowCount, 3);
  },
);
