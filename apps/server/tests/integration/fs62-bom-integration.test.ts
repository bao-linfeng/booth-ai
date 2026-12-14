import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Readable } from 'node:stream';
import multipart from '@fastify/multipart';
import ExcelJS from 'exceljs';
import type { Redis } from 'ioredis';
import { registerAdminAuthorization } from '../../src/http/admin/authorization.js';
import { registerAdminFs62BomRoutes } from '../../src/http/admin/fs62-bom/index.js';
import { registerClientFs62BomRoutes } from '../../src/http/client/fs62-bom/index.js';
import { defaultFs62BomRules } from '../../src/modules/booth-design/bom-rules.js';
import type { Principal } from '../../src/modules/identity/principal.js';
import { contractApp } from '../helpers/http-app.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

function fs62RenderingMultipart(designId: string) {
  const boundary = 'fs62-rendering-boundary';
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const files = (['front', 'left', 'right'] as const).flatMap(view => [
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${view}"; filename="${view}.png"\r\nContent-Type: image/png\r\n\r\n`,
    ),
    png,
    Buffer.from('\r\n'),
  ]);
  return {
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="designId"\r\n\r\n${designId}\r\n`),
      ...files,
      Buffer.from(`--${boundary}--\r\n`),
    ]),
  };
}

test(
  'client preview, version saving, owner isolation and admin export use the same BOM',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const owner = randomUUID(),
      other = randomUUID(),
      operator = randomUUID(),
      designId = randomUUID();
    await pool.query("INSERT INTO users(id, external_user_id, username) VALUES ($1, 1, 'fs62-owner'), ($2, 2, 'fs62-other')", [
      owner,
      other,
    ]);
    await pool.query("INSERT INTO admins(id, external_user_id, username) VALUES ($1, 1, 'fs62-operator')", [operator]);
    const app = contractApp();
    t.after(() => app.close());
    await app.register(multipart);
    app.decorateRequest('principal', null);
    app.addHook('onRequest', async request => {
      const actor = request.headers['x-test-actor'];
      if (!actor) return;
      request.principal = {
        site: actor === 'admin' || actor === 'viewer' ? 'admin' : 'client',
        localId: actor === 'other' ? other : actor === 'admin' || actor === 'viewer' ? operator : owner,
        permissions: actor === 'admin' ? ['fs62-bom.read', 'fs62-bom-rules.read', 'fs62-bom-rules.write'] : ['fs62-bom-rules.read'],
      } as Principal;
    });
    const storedObjects = new Set<string>();
    const storage = {
      async putBuffer(key: string) {
        storedObjects.add(key);
      },
      async deleteObject(key: string) {
        storedObjects.delete(key);
      },
      async signDownload(key: string) {
        return `https://assets.example/${key}`;
      },
    };
    const config = { fs62: { blenderExecutable: 'blender', assetsDirectory: '/app/fs62-studio', enabled: true } } as never;
    await app.register(
      client => registerClientFs62BomRoutes(client, pool, { eval: async () => 1 } as unknown as Redis, storage as never, config),
      {
        prefix: '/client',
      },
    );
    await app.register(
      async admin => {
        registerAdminAuthorization(admin);
        await registerAdminFs62BomRoutes(admin, pool, storage as never);
      },
      { prefix: '/admin' },
    );

    const client = '/client/booth-designs/bom',
      admin = '/admin/booth-designs/bom/versions';
    const latestRenderingBeforeSave = await app.inject({
      url: `${client}/renderings/latest?designId=${designId}`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(latestRenderingBeforeSave.statusCode, 200, latestRenderingBeforeSave.body);
    assert.equal(latestRenderingBeforeSave.json().data, null);
    const latestModelJobBeforeSubmit = await app.inject({
      url: `${client}/model-jobs/latest?designId=${designId}`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(latestModelJobBeforeSubmit.statusCode, 200, latestModelJobBeforeSubmit.body);
    assert.equal(latestModelJobBeforeSubmit.json().data, null);
    const layout = {
      width: 6000,
      depth: 3000,
      height: 2500,
      walls: [{ id: 'w1', name: '背墙', x: 0, y: 0, length: 1984, thickness: 62, angle: 0 }],
      doors: [],
      columns: [],
      fixtures: [],
    };
    const structureJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, layout, structureOnly: true },
    });
    assert.equal(structureJob.statusCode, 200, structureJob.body);
    const latestStructureJob = await app.inject({
      url: `${client}/model-jobs/latest?designId=${designId}&structureOnly=true`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(latestStructureJob.statusCode, 200, latestStructureJob.body);
    assert.equal(latestStructureJob.json().data.structureOnly, true);
    assert.equal(latestStructureJob.json().data.previews, null);
    const latestVisualJob = await app.inject({
      url: `${client}/model-jobs/latest?designId=${designId}&structureOnly=false`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(latestVisualJob.statusCode, 200, latestVisualJob.body);
    assert.equal(latestVisualJob.json().data, null);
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
    const renderingRequest = fs62RenderingMultipart(designId);
    const rendering = await app.inject({
      method: 'POST',
      url: `${client}/renderings`,
      headers: { ...renderingRequest.headers, 'x-test-actor': 'owner' },
      payload: renderingRequest.payload,
    });
    assert.equal(rendering.statusCode, 200, rendering.body);
    assert.deepEqual(Object.keys(rendering.json().data.images).sort(), ['front', 'left', 'right']);
    assert.equal([...storedObjects].filter(key => key.includes('/fs62-renderings/')).length, 3);
    const latestRendering = await app.inject({
      url: `${client}/renderings/latest?designId=${designId}`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(latestRendering.statusCode, 200, latestRendering.body);
    assert.equal(
      (await app.inject({ url: `${client}/renderings/latest?designId=${designId}`, headers: { 'x-test-actor': 'other' } })).statusCode,
      404,
    );
    assert.equal(
      (await app.inject({ url: `${client}/model-jobs/latest?designId=${designId}`, headers: { 'x-test-actor': 'other' } })).statusCode,
      404,
    );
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
    assert.equal(detail.json().data.layout.brief, undefined);
    for (const [url, actor] of [
      [ownedFile, 'owner'],
      [`${admin}/${version.id}/xlsx`, 'admin'],
    ] as const) {
      const file = await app.inject({ url, headers: { 'x-test-actor': actor } });
      assert.equal(file.statusCode, 200);
      assert.match(String(file.headers['content-type']), /spreadsheetml/);
      assert.equal(file.rawPayload.subarray(0, 2).toString(), 'PK');
    }

    const rulesUrl = '/admin/booth-designs/bom/rules';
    const readRules = await app.inject({ url: rulesUrl, headers: { 'x-test-actor': 'viewer' } });
    assert.equal(readRules.statusCode, 200, readRules.body);
    const ruleVersion = readRules.json().data;
    assert.deepEqual(ruleVersion.settings, defaultFs62BomRules.settings);
    const writeRules = (expectedVersion: number, settings: unknown, actor = 'admin') =>
      app.inject({ method: 'PUT', url: rulesUrl, headers: { 'x-test-actor': actor }, payload: { expectedVersion, settings } });
    const material = { kind: 'material', per: 'wall', sku: 'FS62-TEST', name: '墙体补充配件', spec: '测试规格', quantity: 3, unit: '套' };
    const configured = { ...ruleVersion.settings, deckMm: 21, rules: [material, { kind: 'review', per: 'door', name: '检查门锁' }] };
    assert.equal((await writeRules(1, configured, 'viewer')).statusCode, 403);
    assert.equal((await writeRules(1, { ...configured, archOutsideGraphicMm: 500 })).statusCode, 400);
    assert.equal((await writeRules(1, { ...configured, rules: [{ ...material, quantity: 0 }] })).statusCode, 400);
    const updates = await Promise.all([writeRules(1, configured), writeRules(1, configured)]);
    assert.deepEqual(updates.map(response => response.statusCode).sort(), [200, 409], updates.map(response => response.body).join('\n'));
    const changedPreview = await app.inject({ method: 'POST', url: `${client}/preview`, payload: { layout } });
    assert.equal(changedPreview.statusCode, 200, changedPreview.body);
    const changed = changedPreview.json().data;
    assert.equal(changed.ruleVersion, 2);
    assert.equal(changed.heightMm, 2005);
    assert.equal(changed.rows.find((row: { sku: string }) => row.sku === material.sku)?.qty, 3);
    assert.ok(!changed.notes.includes('检查门锁'));
    const withDoor = await app.inject({
      method: 'POST',
      url: `${client}/preview`,
      payload: {
        layout: { ...layout, doors: [{ name: '成品门', x: 2000, y: 0, height: 2480 }] },
      },
    });
    assert.equal(withDoor.statusCode, 200, withDoor.body);
    assert.ok(withDoor.json().data.notes.includes('检查门锁'));
    for (const [url, expectedRule] of [
      [`${client}/xlsx`, 2],
      [ownedFile, 1],
    ] as const) {
      const file = await app.inject({
        url,
        ...(expectedRule === 2 ? { method: 'POST' as const, payload: { layout, name: '当前草稿' } } : {}),
        headers: { 'x-test-actor': 'owner' },
      });
      assert.equal(file.statusCode, 200, file.body);
      const workbook = await new ExcelJS.Workbook().xlsx.read(Readable.from([file.rawPayload]));
      const sheet = workbook.getWorksheet('方案清单');
      assert.match(sheet?.getCell('A3').text ?? '', new RegExp(`规则 v${expectedRule}`));
      if (expectedRule === 2) assert.ok(sheet?.getColumn(1).values?.includes(material.sku));
      else assert.ok(!sheet?.getColumn(1).values?.includes(material.sku));
    }
    const savedAfterRuleChange = await save('owner', 4000);
    assert.equal(savedAfterRuleChange.statusCode, 200, savedAfterRuleChange.body);
    assert.equal(savedAfterRuleChange.json().data.revision, 3);
    assert.equal(savedAfterRuleChange.json().data.bom.ruleVersion, 2);

    const edited = await writeRules(2, { ...configured, rules: [{ ...material, quantity: 5 }] });
    assert.equal(edited.statusCode, 200, edited.body);
    const editedPreview = await app.inject({ method: 'POST', url: `${client}/preview`, payload: { layout } });
    assert.equal(editedPreview.statusCode, 200, editedPreview.body);
    assert.equal(editedPreview.json().data.rows.find((row: { sku: string }) => row.sku === material.sku)?.qty, 5);
    const removed = await writeRules(3, { ...configured, rules: [] });
    assert.equal(removed.statusCode, 200, removed.body);
    const afterRemoval = await app.inject({ method: 'POST', url: `${client}/preview`, payload: { layout } });
    assert.equal(afterRemoval.statusCode, 200, afterRemoval.body);
    assert.equal(afterRemoval.json().data.ruleVersion, 4);
    assert.ok(!afterRemoval.json().data.rows.some((row: { sku: string }) => row.sku === material.sku));

    const brief = { theme: '新品体验展', decor: '蓝白配色，展台主灯用暖光。' };
    const arches = [{ span: 992, reach: 1984, offset: 0 }];
    const decorated = { ...layout, brief, walls: layout.walls.map(wall => ({ ...wall, arches })) };
    const saveDecorated = (data: typeof decorated) =>
      app.inject({
        method: 'POST',
        url: `${client}/versions`,
        headers: { 'x-test-actor': 'owner' },
        payload: { designId, name: '测试方案', layout: data },
      });
    const decoratedSave = await saveDecorated(decorated);
    assert.equal(decoratedSave.statusCode, 200, decoratedSave.body);
    const decoratedVersion = decoratedSave.json().data;
    assert.equal(decoratedVersion.bom.arches, 1);
    const decoratedDetail = await app.inject({ url: `${admin}/${decoratedVersion.id}`, headers: { 'x-test-actor': 'admin' } });
    assert.equal(decoratedDetail.statusCode, 200, decoratedDetail.body);
    assert.deepEqual(decoratedDetail.json().data.layout.brief, brief);
    assert.deepEqual(decoratedDetail.json().data.layout.walls[0].arches, arches);
    const updatedBrief = await saveDecorated({ ...decorated, brief: { ...brief, decor: '增加灯带。' } });
    assert.equal(updatedBrief.statusCode, 200, updatedBrief.body);
    assert.equal(updatedBrief.json().data.revision, decoratedVersion.revision + 1);
    assert.equal((await saveDecorated({ ...decorated, brief: { ...brief, theme: '展'.repeat(81) } })).statusCode, 400);
  },
);
