import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { createAssetWithVersion } from '../../src/modules/assets/service.js';
import { loadCandidatePool, loadCatalog } from '../../src/modules/match/records/repository.js';
import { createBomImport, createOrReplaceBomFromImport } from '../../src/modules/schemes/bom/imports.js';
import { submitBomVerification } from '../../src/modules/schemes/bom/verification.js';
import { schemeHistory } from '../../src/modules/schemes/history.js';
import { createReview, getSchemeReadiness, publishScheme, unpublishScheme } from '../../src/modules/schemes/reviews.js';
import { createScheme, updateScheme } from '../../src/modules/schemes/service.js';

test(
  'draft through resource maintenance, BOM verification, review, matching and republication',
  { skip: !process.env.BOM_TEST_DATABASE_URL },
  async t => {
    const pool = new pg.Pool({ connectionString: process.env.BOM_TEST_DATABASE_URL });
    const code = 'flow-' + randomUUID();
    const admin = randomUUID();
    t.after(async () => {
      await pool.query('DELETE FROM schemes WHERE code=$1', [code]);
      await pool.query('DELETE FROM admin_audit_logs WHERE admin_id=$1', [admin]);
      await pool.query('DELETE FROM admins WHERE id=$1', [admin]);
      await pool.end();
    });
    await pool.query("INSERT INTO admins(id,external_user_id,username,roles) VALUES($1,$2,$3,ARRAY['ROLE_ADMIN'])", [
      admin,
      Math.floor(Math.random() * 1e12),
      code,
    ]);
    const product = (
      await pool.query<{ id: string }>(
        "SELECT i.id FROM dictionary_items i JOIN dictionaries d ON d.id=i.dictionary_id WHERE d.code='product_system' AND d.enabled AND i.enabled LIMIT 1",
      )
    ).rows[0]!.id;
    const draft = await createScheme(pool, admin, { code, name: code });
    assert.equal(draft.publishStatus, 'draft');
    const updated = await updateScheme(
      pool,
      code,
      admin,
      { lengthMm: 6000, widthMm: 3000, heightMm: 3000, openingCount: 2, productSystemId: product },
      draft.editRevision,
    );
    assert.equal(Number(updated.areaM2), 18);
    await assert.rejects(updateScheme(pool, code, admin, { name: 'stale' }, draft.editRevision), { statusCode: 409 });
    function add(type: 'rendering' | 'mask' | 'artwork' | 'drawing' | 'model', sortOrder = 1, relatedAssetId?: string) {
      const key = randomUUID();
      return createAssetWithVersion(
        pool,
        admin,
        { schemeCode: code, type, name: key, sortOrder, relatedAssetId },
        {
          objectKey: key,
          originalFilename: type === 'model' ? 'test.skp' : 'test.png',
          mimeType: type === 'model' ? 'application/octet-stream' : 'image/png',
          byteSize: 100,
          checksum: 'a'.repeat(64),
          widthPx: 1600,
          heightPx: 900,
        },
      );
    }
    for (const i of [1, 2, 3]) {
      const image = await add('rendering', i);
      await add('mask', i, image.id);
    }
    await add('model');
    await add('drawing');
    await add('artwork');
    const preview = await createBomImport(pool, admin, code, 'test.xlsx', 'hash', randomUUID(), 10, 0, {
      items: [{ productName: 'frame', sourceQuantity: '4', sourceUnit: '件', measurementKind: 'count' }],
      errors: [],
      warnings: [],
    });
    const bom = await createOrReplaceBomFromImport(pool, admin, code, preview.id, 0);
    await submitBomVerification(pool, admin, code, { requestKey: randomUUID(), expectedRevision: bom.revision, decision: 'pass' });
    const review = {
      schemeRevision: updated.editRevision,
      phase: 'overall' as const,
      checks: { assetsComplete: true, bomVerified: true, renderingsAndMasks: true, drawingsComplete: true },
    };
    await createReview(pool, code, admin, { ...review, requestKey: randomUUID(), decision: 'reject', notes: '需复核' });
    assert.equal((await getSchemeReadiness(pool, code)).canPublish, false);
    await createReview(pool, code, admin, { ...review, requestKey: randomUUID(), decision: 'pass' });
    await add('artwork', 2);
    assert.equal((await getSchemeReadiness(pool, code)).canPublish, false);
    await createReview(pool, code, admin, { ...review, requestKey: randomUUID(), decision: 'pass' });
    const catalog = await loadCatalog(pool);
    const count = async () => (await loadCandidatePool(pool, catalog, code)).candidates.length;
    await publishScheme(pool, code, admin, updated.editRevision);
    assert.equal(await count(), 1);
    await unpublishScheme(pool, code, admin, 'test', updated.editRevision);
    assert.equal(await count(), 0);
    await publishScheme(pool, code, admin, updated.editRevision);
    assert.equal(await count(), 1);
    const events = await schemeHistory(pool, code, { assets: ['model'], bom: true, readiness: true, reviewNotes: true });
    for (const action of ['新建方案', '修改基础信息', '上传模型', '导入清单', '清单核验', '整体审核驳回', '主动下架', '发布'])
      assert.ok(
        events.some(e => e.action === action),
        action,
      );
    assert.ok(!events.some(e => e.action.includes('效果图')));
  },
);
