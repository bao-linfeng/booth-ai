import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { registerAdminSchemesRoutes } from '../../src/http/admin/schemes/index.js';
import { registerAdminDesignRecordRoutes } from '../../src/http/admin/design/records/index.js';
import { registerAdminAuthorization } from '../../src/http/admin/authorization.js';
import { allPermissionCodes } from '../../src/modules/identity/permissions.js';
import type { Principal } from '../../src/modules/identity/principal.js';
import { canDeriveDesign, preflightTemplate } from '../../src/modules/design-promotion/derivation.js';
import { contractApp } from '../helpers/http-app.js';
import { projectTestPool } from '../helpers/project-fixtures.js';
import { readyTemplate } from '../helpers/promotion-fixture.js';

test(
  'scheme template gates readiness, permissions, revision confirmation and compatible geometry',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const { code, adminId, id, designId, productSystemId } = await readyTemplate(pool);
    const app = contractApp();
    t.after(() => app.close());
    let permissions: string[] = [...allPermissionCodes];
    app.decorateRequest('principal', null);
    app.addHook('onRequest', async req => {
      req.principal = { site: 'admin', localId: adminId, permissions } as Principal;
    });
    registerAdminAuthorization(app);
    await registerAdminSchemesRoutes(app, pool);
    await registerAdminDesignRecordRoutes(app, pool, {} as Parameters<typeof registerAdminDesignRecordRoutes>[2]);
    const scheme = '/schemes/' + code;
    const design = '/design/records/' + designId;
    const summary = async () => (await app.inject({ url: scheme })).json().data.designTemplate;
    const confirm = (expectedSchemeRevision = 2, expectedTemplateRevision = 1) =>
      app.inject({
        method: 'POST',
        url: scheme + '/design-template/confirm',
        payload: { expectedSchemeRevision, expectedTemplateRevision },
      });
    const available = () => canDeriveDesign(pool, code);
    assert.equal(await available(), true);
    assert.equal(await canDeriveDesign(pool, 'missing'), false);
    assert.equal((await summary()).status, 'confirmed');
    assert.deepEqual((await app.inject({ url: design })).json().data.promotedSchemeCodes, [code]);
    permissions = permissions.filter(key => key !== 'schemes.read');
    assert.equal((await app.inject({ url: design })).json().data.promotedSchemeCodes, undefined);
    permissions = ['schemes.read'];
    assert.equal(await summary(), null);
    assert.equal((await confirm()).statusCode, 403);
    permissions = [...allPermissionCodes];
    await pool.query('UPDATE schemes SET revision=2 WHERE id=$1', [id]);
    assert.equal((await summary()).status, 'pending');
    assert.equal(await available(), false);
    assert.equal((await confirm(1)).statusCode, 409);
    assert.equal((await confirm(2, 2)).statusCode, 409);
    assert.equal((await confirm()).statusCode, 200);
    assert.equal((await summary()).status, 'confirmed');
    assert.equal(await available(), false);
    await pool.query("INSERT INTO scheme_reviews(scheme_id,request_key,scheme_revision,phase,decision) VALUES($1,$2,2,'overall','pass')", [
      id,
      randomUUID(),
    ]);
    assert.equal(await available(), true);
    await pool.query("UPDATE scheme_boms SET status='pending_verification' WHERE scheme_id=$1", [id]);
    await assert.rejects(preflightTemplate(pool, code), { reason: 'DESIGN_TEMPLATE_UNAVAILABLE' });
    await pool.query("UPDATE scheme_boms SET status='verified' WHERE scheme_id=$1", [id]);
    await pool.query('UPDATE schemes SET length_mm=4000,area_sqm=12 WHERE id=$1', [id]);
    assert.equal((await summary()).status, 'incompatible');
    assert.equal((await confirm()).statusCode, 409);
    await pool.query('UPDATE schemes SET length_mm=3000,area_sqm=9 WHERE id=$1', [id]);
    await pool.query("UPDATE dictionary_items SET item_value='unknown-system' WHERE id=$1", [productSystemId]);
    assert.equal(await available(), false);
    assert.equal((await confirm()).statusCode, 409);
    await pool.query("UPDATE dictionary_items SET item_value='fs62_fabric' WHERE id=$1", [productSystemId]);
    assert.equal(await available(), true);
    await pool.query('UPDATE scheme_design_templates SET schema_version=2 WHERE scheme_id=$1', [id]);
    assert.equal(await available(), false);
    await pool.query(`UPDATE scheme_design_templates SET schema_version=1,draft=draft||'{"task":1}'::jsonb WHERE scheme_id=$1`, [id]);
    assert.equal(await available(), false);
  },
);
