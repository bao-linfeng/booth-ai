import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Readable } from 'node:stream';
import multipart from '@fastify/multipart';
import ExcelJS from 'exceljs';
import type { Redis } from 'ioredis';
import { registerClientFs62DesignRoutes } from '../../src/http/client/fs62-designs/index.js';
import { registerAdminFs62DesignRoutes } from '../../src/http/admin/fs62-designs/index.js';
import { registerAdminAuthorization } from '../../src/http/admin/authorization.js';
import { registerAdminFs62BomRoutes } from '../../src/http/admin/fs62-bom/index.js';
import { registerAdminFixtureModelRoutes } from '../../src/http/admin/fixture-models/index.js';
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
        permissions:
          actor === 'admin'
            ? [
                'generation.read',
                'generation.detail',
                'fs62-bom.read',
                'fs62-bom-rules.read',
                'fs62-bom-rules.write',
                'fixture-models.read',
              ]
            : ['fs62-bom-rules.read'],
      } as Principal;
    });
    const storedObjects = new Set<string>();
    let failSigning = false;
    const storage = {
      async putBuffer(key: string) {
        storedObjects.add(key);
      },
      async deleteObject(key: string) {
        storedObjects.delete(key);
      },
      async signDownload(key: string) {
        if (failSigning) throw new Error('S3 signing failed');
        return `https://assets.example/${key}`;
      },
    };
    await pool.query(
      `INSERT INTO fs62_fixture_models(id, group_name, kind, name, width_mm, depth_mm, height_mm, blend_key, thumbnail_key)
       VALUES ('fs62-test-fixture', '通用展具', 'counter', '测试展具', 1000, 500, 900,
         'fs62-fixtures/fs62-test-fixture/model.blend', 'fs62-fixtures/fs62-test-fixture/thumbnail.webp')`,
    );
    await pool.query(
      `INSERT INTO fs62_fixture_models(id, group_name, kind, name, width_mm, depth_mm, height_mm)
       VALUES ('fs62-empty-fixture', '通用展具', 'counter', '缺少模型的展具', 1000, 500, 900)`,
    );
    const config = { fs62: { blenderExecutable: 'blender', assetsDirectory: '/app/fs62-renderer', enabled: true } } as never;
    await app.register(
      client => registerClientFs62BomRoutes(client, pool, { eval: async () => 1 } as unknown as Redis, storage as never, config),
      {
        prefix: '/client',
      },
    );
    await app.register(client => registerClientFs62DesignRoutes(client, pool, { eval: async () => 1 } as unknown as Redis), {
      prefix: '/client',
    });
    await app.register(
      async admin => {
        registerAdminAuthorization(admin);
        await registerAdminFs62DesignRoutes(admin, pool, storage as never);
        await registerAdminFs62BomRoutes(admin, pool, storage as never);
        await registerAdminFixtureModelRoutes(admin, pool, storage as never);
      },
      { prefix: '/admin' },
    );

    const client = '/client/booth-designs/bom',
      admin = '/admin/booth-designs/bom/versions';
    const fixtureCatalog = await app.inject({ url: `${client}/fixture-models` });
    assert.equal(fixtureCatalog.statusCode, 200, fixtureCatalog.body);
    assert.equal(
      fixtureCatalog.json().data.models.find((model: { id: string }) => model.id === 'fs62-test-fixture').thumbnail,
      'https://assets.example/fs62-fixtures/fs62-test-fixture/thumbnail.webp',
    );
    failSigning = true;
    const failedFixtureCatalog = await app.inject({ url: `${client}/fixture-models` });
    assert.equal(failedFixtureCatalog.statusCode, 500, failedFixtureCatalog.body);
    failSigning = false;
    const filteredFixtureModels = await app.inject({
      url: '/admin/fixture-models?groupName=%E9%80%9A%E7%94%A8%E5%B1%95%E5%85%B7',
      headers: { 'x-test-actor': 'admin' },
    });
    assert.equal(filteredFixtureModels.statusCode, 200, filteredFixtureModels.body);
    assert.deepEqual(
      filteredFixtureModels.json().data.items.map((item: { id: string }) => item.id),
      ['fs62-empty-fixture', 'fs62-test-fixture'],
    );
    const latestRenderingBeforeSave = await app.inject({
      url: `${client}/renderings/latest?designId=${designId}`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(latestRenderingBeforeSave.statusCode, 200, latestRenderingBeforeSave.body);
    assert.equal(latestRenderingBeforeSave.json().data, null);
    const latestModelJobBeforeSubmit = await app.inject({
      url: `${client}/model-jobs/latest?designId=${designId}&sourceHash=${'a'.repeat(64)}`,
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
    const path = '/client/fs62-designs/' + designId;
    const headers = { 'x-test-actor': 'owner' };
    const stranger = { 'x-test-actor': 'other' };
    const manager = { 'x-test-actor': 'admin' };
    const payload = { name: '展台草稿', layout, draft: { entities: layout.walls }, conceptJobId: null, artworkJobId: null };
    const savedDesign = await app.inject({ method: 'PUT', url: path, headers, payload });
    assert.equal(savedDesign.statusCode, 200, savedDesign.body);
    assert.equal((await app.inject({ method: 'PUT', url: path, headers: stranger, payload })).statusCode, 404);
    assert.equal(
      (await app.inject({ method: 'PUT', url: path, headers, payload: { ...payload, artworkJobId: randomUUID() } })).statusCode,
      404,
    );
    assert.equal((await app.inject({ url: path, headers: stranger })).statusCode, 404);
    assert.equal((await app.inject({ url: '/client/fs62-designs', headers: stranger })).json().data.total, 0);
    const restored = await app.inject({ url: path, headers });
    assert.equal(restored.statusCode, 200, restored.body);
    assert.deepEqual(restored.json().data.draft, payload.draft);
    const adminDesign = '/admin/fs62-designs/' + designId;
    assert.equal((await app.inject({ url: adminDesign, headers: { 'x-test-actor': 'viewer' } })).statusCode, 403);
    const inspected = await app.inject({ url: adminDesign, headers: manager });
    assert.equal(inspected.statusCode, 200, inspected.body);
    assert.deepEqual(inspected.json().data.layout, layout);
    assert.equal(inspected.json().data.draft, undefined);
    assert.equal(inspected.json().data.artwork, null);
    const draft = {
      artwork: {
        source: 'official',
        style: 'coast',
        brand: 'Kiri',
        title: '奶酪',
        subtitle: '草莓味',
        logo: 'https://example.org/logo',
        product: 'data:image/webp;base64,AAAA',
      },
      activeFace: 'w1',
      entities: [
        { kind: 'wall', id: 'w1', name: '背墙', width: 1984, depth: 62, x: 0, y: 2938 },
        { kind: 'wall', id: 'w2', name: '侧墙', width: 62, depth: 2480, x: 0, y: 0 },
        { kind: 'fixture', id: 'f1' },
      ],
      faces: { w2: { style: 'launch', title: '限定', direction: 'front', image: 'data:image/svg+xml;base64,AAAA' } },
    };
    assert.equal((await app.inject({ method: 'PUT', url: path, headers, payload: { ...payload, draft } })).statusCode, 200);
    const listed = await app.inject({ url: '/client/fs62-designs', headers });
    assert.equal(listed.statusCode, 200, listed.body);
    const summary = listed.json().data.items.find((item: { designId: string }) => item.designId === designId);
    assert.deepEqual(summary.preview, {
      width: 6000,
      depth: 3000,
      blocks: [
        { kind: 'wall', width: 1984, depth: 62, x: 0, y: 2938 },
        { kind: 'wall', width: 62, depth: 2480, x: 0, y: 0 },
      ],
    });
    assert.ok(!('draft' in summary) && !('layout' in summary));
    const artworkDetail = await app.inject({ url: adminDesign, headers: manager });
    assert.equal(artworkDetail.statusCode, 200, artworkDetail.body);
    const { artwork, artworkJobId } = artworkDetail.json().data;
    assert.equal(artworkJobId, null);
    assert.equal(artwork.source, 'official');
    assert.equal(artwork.brand, 'Kiri');
    assert.equal(artwork.logo, '');
    assert.equal(artwork.product, draft.artwork.product);
    assert.equal(artwork.templates.find((item: { key: string }) => item.key === artwork.style).name, '极简杂志');
    assert.deepEqual(artwork.faces, [
      { id: 'w1', name: '背墙', direction: 'back' },
      { id: 'w2', name: '侧墙', direction: 'front', title: '限定', style: 'launch' },
    ]);
    const found = await app.inject({ url: '/admin/fs62-designs?designId=' + designId, headers: manager });
    assert.equal(found.statusCode, 200, found.body);
    assert.equal(found.json().data.total, 1);
    assert.ok(!('preview' in found.json().data.items[0]));
    const unavailableFixtureJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: {
        designId,
        sourceHash: 'd'.repeat(64),
        layout: {
          ...layout,
          fixtures: [{ name: '缺少模型的展具', x: 0, y: 0, width: 1000, depth: 500, modelId: 'fs62-empty-fixture' }],
        },
      },
    });
    assert.equal(unavailableFixtureJob.statusCode, 409, unavailableFixtureJob.body);
    assert.equal(unavailableFixtureJob.json().error.reason, 'FIXTURE_MODEL_UNAVAILABLE');
    const fixtureModelJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: {
        designId,
        sourceHash: 'e'.repeat(64),
        layout: {
          ...layout,
          fixtures: [{ name: '测试展具', kind: 'other', x: 0, y: 0, width: 1000, depth: 500, modelId: 'fs62-test-fixture' }],
        },
      },
    });
    assert.equal(fixtureModelJob.statusCode, 200, fixtureModelJob.body);
    const storedFixtureLayout = await pool.query<{ kind: string }>(
      "SELECT layout->'fixtures'->0->>'kind' AS kind FROM fs62_model_jobs WHERE id = $1",
      [fixtureModelJob.json().data.id],
    );
    assert.equal(storedFixtureLayout.rows[0]?.kind, 'counter');
    const sourceHash = 'a'.repeat(64);
    const structureJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash, layout, structureOnly: true },
    });
    assert.equal(structureJob.statusCode, 200, structureJob.body);
    const repeatedStructureJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: {
        designId,
        sourceHash,
        structureOnly: true,
        layout: { ...layout, fixtures: [{ name: '柜台', x: 0, y: 0, width: 1000, depth: 500 }] },
        artworkFiles: { 'w1-front': 'aGVsbG8=' },
      },
    });
    assert.equal(repeatedStructureJob.statusCode, 200, repeatedStructureJob.body);
    assert.equal(repeatedStructureJob.json().data.id, structureJob.json().data.id);
    await pool.query("UPDATE fs62_model_jobs SET status = 'failed' WHERE id = $1", [structureJob.json().data.id]);
    const retriedStructureJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash, layout, structureOnly: true },
    });
    assert.equal(retriedStructureJob.statusCode, 200, retriedStructureJob.body);
    assert.notEqual(retriedStructureJob.json().data.id, structureJob.json().data.id);
    const changedStructureJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash: 'b'.repeat(64), layout: { ...layout, width: 5000 }, structureOnly: true },
    });
    assert.equal(changedStructureJob.statusCode, 200, changedStructureJob.body);
    assert.notEqual(changedStructureJob.json().data.id, structureJob.json().data.id);
    const latestStructureJob = await app.inject({
      url: `${client}/model-jobs/latest?designId=${designId}&sourceHash=${sourceHash}&structureOnly=true`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(latestStructureJob.statusCode, 200, latestStructureJob.body);
    assert.equal(latestStructureJob.json().data.structureOnly, true);
    assert.equal(latestStructureJob.json().data.sourceHash, sourceHash);
    assert.equal(latestStructureJob.json().data.previews, null);
    const latestVisualJob = await app.inject({
      url: `${client}/model-jobs/latest?designId=${designId}&sourceHash=${sourceHash}&structureOnly=false`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(latestVisualJob.statusCode, 200, latestVisualJob.body);
    assert.equal(latestVisualJob.json().data, null);
    const visualJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash, layout },
    });
    assert.equal(visualJob.statusCode, 200, visualJob.body);
    const repeatedVisualJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash, layout },
    });
    assert.equal(repeatedVisualJob.statusCode, 200, repeatedVisualJob.body);
    assert.equal(repeatedVisualJob.json().data.id, visualJob.json().data.id);
    const artworkJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash, layout, preview_faces: { 'w1-front': '品牌画面' }, artworkFiles: { 'w1-front': 'aGVsbG8=' } },
    });
    assert.equal(artworkJob.statusCode, 200, artworkJob.body);
    assert.notEqual(artworkJob.json().data.id, visualJob.json().data.id);
    const repeatedArtworkJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash, layout, preview_faces: { 'w1-front': '品牌画面' }, artworkFiles: { 'w1-front': 'aGVsbG8=' } },
    });
    assert.equal(repeatedArtworkJob.statusCode, 200, repeatedArtworkJob.body);
    assert.equal(repeatedArtworkJob.json().data.id, artworkJob.json().data.id);
    const separateDesign = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId: randomUUID(), sourceHash, layout, structureOnly: true },
    });
    assert.equal(separateDesign.statusCode, 200, separateDesign.body);
    assert.notEqual(separateDesign.json().data.id, retriedStructureJob.json().data.id);
    const structureList = await app.inject({
      url: `/admin/fs62-model-jobs?designId=${designId}&structureOnly=true`,
      headers: { 'x-test-actor': 'admin' },
    });
    assert.equal(structureList.statusCode, 200, structureList.body);
    assert.equal(structureList.json().data.total, 3);
    for (const item of structureList.json().data.items) {
      assert.equal(item.designId, designId);
      assert.equal(item.structureOnly, true);
    }
    const changedArtworkJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: {
        designId,
        sourceHash: 'c'.repeat(64),
        layout,
        preview_faces: { 'w1-front': '品牌画面' },
        artworkFiles: { 'w1-front': 'd29ybGQ=' },
      },
    });
    assert.equal(changedArtworkJob.statusCode, 200, changedArtworkJob.body);
    assert.notEqual(changedArtworkJob.json().data.id, artworkJob.json().data.id);
    const changedVisualJob = await app.inject({
      method: 'POST',
      url: `${client}/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash: 'b'.repeat(64), layout: { ...layout, width: 5000 } },
    });
    assert.equal(changedVisualJob.statusCode, 200, changedVisualJob.body);
    assert.notEqual(changedVisualJob.json().data.id, visualJob.json().data.id);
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
      (
        await app.inject({
          url: `${client}/model-jobs/latest?designId=${designId}&sourceHash=${sourceHash}`,
          headers: { 'x-test-actor': 'other' },
        })
      ).statusCode,
      404,
    );
    assert.equal((await save('other')).statusCode, 404);
    const ownedFile = `${client}/versions/${version.id}/xlsx`;
    assert.equal((await app.inject({ url: ownedFile, headers: { 'x-test-actor': 'other' } })).statusCode, 404);
    const emptyList = await app.inject({ url: `${admin}?designId=${randomUUID()}`, headers: { 'x-test-actor': 'admin' } });
    assert.equal(emptyList.statusCode, 200, emptyList.body);
    assert.equal(emptyList.json().data.total, 0);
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
