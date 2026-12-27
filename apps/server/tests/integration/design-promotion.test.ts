import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { transaction } from '../../src/infra/database.js';
import { prepareAssets } from '../../src/modules/design/records/assets.js';
import { promote } from '../../src/modules/design-promotion/service.js';
import { listMappings, saveMapping, removeMapping } from '../../src/modules/design-materials/mappings.js';
import { projectTestPool } from '../helpers/project-fixtures.js';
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
    const config = { enabled: false, bridgeUrl: '', bridgeTokenFile: '', assetsDirectory: '', blenderExecutable: '' };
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
    assert.equal((await listMappings(pool, productSystemId)).items[0]?.factor, 3);
    await removeMapping(pool, mapping);
    assert.equal((await listMappings(pool, productSystemId)).items.length, 0);
  },
);
