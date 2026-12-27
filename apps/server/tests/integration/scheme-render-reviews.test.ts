import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { registerAdminAuthorization } from '../../src/http/admin/authorization.js';
import { registerAdminReviewsRoutes } from '../../src/http/admin/reviews/index.js';
import { allPermissionCodes } from '../../src/modules/identity/permissions.js';
import type { Principal } from '../../src/modules/identity/principal.js';
import { getSchemeReadiness } from '../../src/modules/schemes/readiness.js';
import { contractApp } from '../helpers/http-app.js';
import { migrateTestSchema } from '../helpers/migrate-test-schema.js';

test(
  'render review binds versions, blocks empty masks, checks permissions and retains replaced-file history',
  { skip: !process.env.ASSET_TEST_DATABASE_URL },
  async t => {
    const schema = 'render_review_' + randomUUID().replaceAll('-', '');
    const connectionString = process.env.ASSET_TEST_DATABASE_URL;
    const db = new pg.Pool({ connectionString });
    const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema });
    const app = contractApp();
    await db.query('CREATE SCHEMA ' + schema);
    t.after(async () => {
      await app.close();
      await pool.end();
      await db.query('DROP SCHEMA ' + schema + ' CASCADE');
      await db.end();
    });
    await migrateTestSchema(pool);
    const admin = randomUUID(),
      scheme = randomUUID();
    await pool.query("INSERT INTO admins(id,external_user_id,username) VALUES($1,1,'checker')", [admin]);
    await pool.query("INSERT INTO schemes(id,code,name) VALUES($1,'test','test')", [scheme]);
    let permissions: string[] = allPermissionCodes;
    app.decorateRequest('principal', null);
    app.addHook('onRequest', async req => {
      req.principal = { site: 'admin', localId: admin, permissions } as Principal;
    });
    registerAdminAuthorization(app);
    await registerAdminReviewsRoutes(app, pool);
    const url = '/schemes/test/render-reviews';
    const list = async () => {
      const resp = await app.inject({ url });
      assert.equal(resp.statusCode, 200, resp.body);
      return resp.json().data;
    };
    const pending = async () => (await getSchemeReadiness(pool, 'test')).coreBlockers.includes('RENDER_REVIEW_REQUIRED');
    assert.equal((await list()).enabled, false);
    assert.equal(await pending(), false);

    const rendering = randomUUID(),
      imageVersion = randomUUID(),
      assetId = randomUUID(),
      versionId = randomUUID(),
      drawing = randomUUID(),
      drawingVersion = randomUUID();
    await pool.query(
      `INSERT INTO scheme_assets(id,scheme_id,type,name,related_asset_id) VALUES
   ($2,$1,'rendering','front',NULL),($3,$1,'mask','front-mask',$2),($4,$1,'drawing','drawing',NULL)`,
      [scheme, rendering, assetId, drawing],
    );
    async function version(id: string, asset: string) {
      await pool.query(
        `INSERT INTO asset_versions(id,asset_id,object_key,original_filename,mime_type,byte_size,checksum,width_px,height_px)
     VALUES($1,$2,$3,'test.png','image/png',123,'test',800,600)`,
        [id, asset, randomUUID()],
      );
    }
    await version(imageVersion, rendering);
    await version(versionId, assetId);
    await version(drawingVersion, drawing);
    const otherVersion = randomUUID();
    await pool.query(
      `INSERT INTO scheme_render_batches(scheme_id,design_id,design_revision,generated_versions,manifest)
   VALUES ($1,$2,1,$3,$4)`,
      [
        scheme,
        randomUUID(),
        { [imageVersion]: 'front.png', [versionId]: 'front-mask.png', [otherVersion]: 'left-mask.png' },
        { files: { 'front-mask.png': { coverage: 0 }, 'left-mask.png': { coverage: 0.3 } } },
      ],
    );
    assert.equal(await pending(), true);
    const current = await list();
    assert.equal(current.items.length, 2);
    assert.equal(current.items[1].coverage, 0);
    const review = { assetId, assetRevision: 1, versionId, renderingVersionId: imageVersion, type: 'mask', decision: 'pass' };
    const submit = async (payload: typeof review | Record<string, unknown>, status: number) => {
      const resp = await app.inject({ url, method: 'POST', payload });
      assert.equal(resp.statusCode, status, resp.body);
    };
    await submit(review, 400);
    await submit({ ...review, decision: 'reject', notes: '  ' }, 400);
    await submit({ ...review, decision: 'reject', notes: '空蒙版' }, 200);
    permissions = ['schemes.read', 'assets-masks.read', 'assets-renderings.read'];
    const limited = await list();
    assert.equal(limited.items.length, 1);
    assert.equal(limited.items[0].notes, null);
    assert.equal(limited.items[0].adminId, null);
    assert.equal(limited.history.length, 0);
    permissions.push('schemes.review', 'schemes.readiness');
    await submit(review, 403);
    permissions = allPermissionCodes;
    // 尺寸相同、覆盖率正常，但原始渲染视角不同，禁止通过。
    await version(otherVersion, assetId);
    await pool.query('UPDATE scheme_assets SET revision=2 WHERE id=$1', [assetId]);
    await submit({ ...review, assetRevision: 2, versionId: otherVersion }, 400);
    const replacement = randomUUID();
    await version(replacement, assetId);
    await pool.query('UPDATE scheme_assets SET revision=3 WHERE id=$1', [assetId]);
    await submit(review, 409);
    await submit({ ...review, assetRevision: 3, versionId: replacement }, 200);
    await submit({ ...review, assetId: drawing, type: 'drawing', versionId: drawingVersion, renderingVersionId: null }, 200);
    assert.equal(await pending(), false);
    await version(randomUUID(), rendering);
    await submit({ ...review, assetRevision: 3, versionId: replacement }, 409);
    assert.equal(await pending(), true);
    const after = await list();
    assert.equal(after.items[1].decision, null);
    assert.equal(after.items[1].generated, false);
    assert.equal(after.history.length, 3);
    assert.equal(after.history[2].notes, '空蒙版');
    assert.equal(after.history[2].adminName, 'checker');
  },
);
