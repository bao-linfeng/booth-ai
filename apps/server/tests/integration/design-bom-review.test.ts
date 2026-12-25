import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { registerAdminAuthorization } from '../../src/http/admin/authorization.js';
import { registerAdminDesignBomRoutes } from '../../src/http/admin/design/bom/index.js';
import type { Principal } from '../../src/modules/identity/principal.js';
import { contractApp } from '../helpers/http-app.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

test(
  'BOM confirmation records the archived issues once per version and checks both permissions',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const owner = randomUUID(),
      operator = randomUUID(),
      designId = randomUUID();
    await pool.query("INSERT INTO users(id, external_user_id, username) VALUES ($1, 1, 'owner')", [owner]);
    await pool.query("INSERT INTO admins(id, external_user_id, username) VALUES ($1, 1, 'reviewer')", [operator]);
    await pool.query('INSERT INTO design_records(id,user_id) VALUES ($1,$2)', [designId, owner]);
    const layout = { width: 3000, depth: 3000, height: 2495, walls: [], columns: [], doors: [], fixtures: [] };
    const issue = { code: 'SITE_CHECK', severity: 'warning', message: 'Check site', params: { count: 1 } };
    const bom = {
      ruleVersion: 1,
      rows: [],
      notes: [issue.message],
      frames: 0,
      columns: 0,
      fixtures: 0,
      doors: 0,
      walls: 0,
      arches: 0,
      area: 9,
      heightMm: 2495,
      issues: [issue],
    };
    const url = async (revision: number, snapshot: unknown) => {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO design_bom_versions(id, design_id, revision, name, layout, bom, content_hash)
      VALUES($1,$2,$3,'Archived BOM',$4,$5,$6)`,
        [id, designId, revision, layout, snapshot, id],
      );
      return '/design/bom/versions/' + id;
    };
    const first = await url(1, bom);
    const app = contractApp();
    t.after(() => app.close());
    app.decorateRequest('principal', null);
    app.addHook('onRequest', async request => {
      const role = request.headers.role;
      const permissions = [role === 'publisher' ? '' : 'design-bom.read', role === 'viewer' ? '' : 'design-bom-rules.publish'].filter(
        Boolean,
      );
      request.principal = { site: 'admin', localId: operator, permissions } as Principal;
    });
    registerAdminAuthorization(app);
    await registerAdminDesignBomRoutes(app, pool, {} as never);
    const confirm = (path: string, role = 'admin', description = 'Reviewed on site') =>
      app.inject({ method: 'POST', url: path + '/confirm', headers: { role }, payload: { description } });
    assert.equal((await confirm(first, 'viewer')).statusCode, 403);
    assert.equal((await confirm(first, 'publisher')).statusCode, 403);
    assert.equal((await confirm(first, 'admin', '   ')).statusCode, 400);
    const responses = await Promise.all([confirm(first), confirm(first)]);
    assert.deepEqual(responses.map(r => r.statusCode).sort(), [200, 409]);
    const review = responses.find(r => r.statusCode === 200)!.json().data;
    assert.equal(review.confirmedBy, 'reviewer');
    assert.ok(Date.parse(review.confirmedAt));
    assert.equal(review.description, 'Reviewed on site');
    assert.deepEqual(review.issues, [issue]);
    await pool.query("UPDATE admins SET username = 'updated' WHERE id=$1", [operator]);
    const detail = await app.inject({ url: first });
    assert.equal(detail.statusCode, 200, detail.body);
    assert.deepEqual(detail.json().data.review, review);
    assert.deepEqual(detail.json().data.bom, bom);
    const next = await url(2, bom);
    assert.equal((await app.inject({ url: next })).json().data.review, null);
    const blocked = await url(3, { ...bom, issues: [{ ...issue, severity: 'error' }] });
    assert.equal((await confirm(blocked)).statusCode, 400);
    const historical = await url(4, { ...bom, issues: undefined });
    assert.deepEqual((await confirm(historical)).json().data.issues, [
      { code: 'ARCHIVED_NOTE', severity: 'warning', message: issue.message },
    ]);
  },
);
