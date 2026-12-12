import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Redis } from 'ioredis';
import { registerAdminAuthorization } from '../../src/http/admin/authorization.js';
import { registerAdminFs62BomRoutes } from '../../src/http/admin/fs62-bom/index.js';
import { registerClientFs62BomRoutes } from '../../src/http/client/fs62-bom/index.js';
import type { Principal } from '../../src/modules/identity/principal.js';
import { contractApp } from '../helpers/http-app.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

test(
  'client preview, version saving, owner isolation and admin export use the same BOM',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const owner = randomUUID(),
      other = randomUUID(),
      designId = randomUUID();
    await pool.query("INSERT INTO users(id, external_user_id, username) VALUES ($1, 1, 'fs62-owner'), ($2, 2, 'fs62-other')", [
      owner,
      other,
    ]);
    const app = contractApp();
    t.after(() => app.close());
    app.decorateRequest('principal', null);
    app.addHook('onRequest', async request => {
      const actor = request.headers['x-test-actor'];
      if (!actor) return;
      request.principal = {
        site: actor === 'admin' || actor === 'viewer' ? 'admin' : 'client',
        localId: actor === 'other' ? other : owner,
        permissions: actor === 'admin' ? ['fs62-bom.read'] : [],
      } as Principal;
    });
    await app.register(client => registerClientFs62BomRoutes(client, pool, { eval: async () => 1 } as unknown as Redis), {
      prefix: '/client',
    });
    await app.register(
      async admin => {
        registerAdminAuthorization(admin);
        await registerAdminFs62BomRoutes(admin, pool);
      },
      { prefix: '/admin' },
    );

    const client = '/client/booth-designs/bom',
      admin = '/admin/booth-designs/bom/versions';
    const layout = {
      width: 6000,
      depth: 3000,
      height: 2500,
      walls: [{ id: 'w1', name: '背墙', x: 0, y: 0, length: 1984, thickness: 62, angle: 0 }],
      doors: [],
      columns: [],
      fixtures: [],
    };
    const preview = await app.inject({ method: 'POST', url: `${client}/preview`, payload: { layout } });
    assert.equal(preview.statusCode, 200, preview.body);
    const save = (actor?: string, depth = 3000) =>
      app.inject({
        method: 'POST',
        url: `${client}/versions`,
        headers: actor ? { 'x-test-actor': actor } : {},
        payload: { designId, name: '测试方案', layout: { ...layout, depth } },
      });
    assert.equal((await save()).statusCode, 401);
    const [first, repeat] = await Promise.all([save('owner'), save('owner')]);
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(repeat.statusCode, 200, repeat.body);
    const version = first.json().data;
    assert.deepEqual(version.bom, preview.json().data);
    assert.equal(version.id, repeat.json().data.id);
    assert.equal(version.revision, 1);
    const second = await save('owner', 4000);
    assert.equal(second.statusCode, 200, second.body);
    assert.equal(second.json().data.revision, 2);
    assert.equal((await save('other')).statusCode, 404);
    const ownedFile = `${client}/versions/${version.id}/xlsx`;
    assert.equal((await app.inject({ url: ownedFile, headers: { 'x-test-actor': 'other' } })).statusCode, 404);
    const list = await app.inject({ url: `${admin}?keyword=fs62-owner`, headers: { 'x-test-actor': 'admin' } });
    assert.equal(list.statusCode, 200, list.body);
    assert.deepEqual(
      list.json().data.items.map((item: { revision: number }) => item.revision),
      [2, 1],
    );
    assert.equal((await app.inject({ url: `${admin}/${version.id}`, headers: { 'x-test-actor': 'viewer' } })).statusCode, 403);
    const detail = await app.inject({ url: `${admin}/${version.id}`, headers: { 'x-test-actor': 'admin' } });
    assert.equal(detail.statusCode, 200, detail.body);
    assert.deepEqual(detail.json().data.bom, version.bom);
    for (const [url, actor] of [
      [ownedFile, 'owner'],
      [`${admin}/${version.id}/xlsx`, 'admin'],
    ] as const) {
      const file = await app.inject({ url, headers: { 'x-test-actor': actor } });
      assert.equal(file.statusCode, 200);
      assert.match(String(file.headers['content-type']), /spreadsheetml/);
      assert.equal(file.rawPayload.subarray(0, 2).toString(), 'PK');
    }
  },
);
