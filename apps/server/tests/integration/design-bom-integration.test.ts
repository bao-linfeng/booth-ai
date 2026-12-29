import { registerDraftRoutes } from '../../src/http/client/design/drafts/index.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Readable } from 'node:stream';
import multipart from '@fastify/multipart';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import type { Redis } from 'ioredis';
import { registerClientDesignRecordRoutes } from '../../src/http/client/design/records/index.js';
import { registerAdminDesignRecordRoutes } from '../../src/http/admin/design/records/index.js';
import { registerAdminAuthorization } from '../../src/http/admin/authorization.js';
import { registerAdminDesignBomRoutes } from '../../src/http/admin/design/bom/index.js';
import { registerAdminFixtureModelRoutes } from '../../src/http/admin/design/fixtures/index.js';
import { registerClientDesignBomRoutes } from '../../src/http/client/design/bom/index.js';
import { processDesignModelJob } from '../../src/modules/design/models/model-jobs.js';
import { defaultFs62BomRules } from '../../src/modules/design/product-systems/fs62/bom-rules.js';
import type { Principal } from '../../src/modules/identity/principal.js';
import { contractApp } from '../helpers/http-app.js';
import { projectTestPool, seedRenderAssets } from '../helpers/project-fixtures.js';

function designRenderingMultipart(designId: string, draftRevision?: number) {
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
      ...(draftRevision
        ? [Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="draftRevision"\r\n\r\n${draftRevision}\r\n`)]
        : []),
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
    await seedRenderAssets(pool);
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
                'design-records.read',
                'design-model-jobs.read',
                'design-records.detail',
                'design-model-jobs.detail',
                'design-bom.read',
                'design-bom-rules.read',
                'design-bom-rules.write',
                'design-bom-rules.simulate',
                'design-bom-rules.publish',
                'design-fixtures.read',
              ]
            : ['design-bom-rules.read'],
      } as Principal;
    });
    const storedObjects = new Map<string, Buffer>();
    let failSigning = false;
    const storage = {
      async putBuffer(key: string, bytes: Uint8Array) {
        storedObjects.set(key, Buffer.from(bytes));
      },
      async getBuffer(key: string) {
        return storedObjects.get(key)!;
      },
      async signDownloadWithName(key: string, filename: string) {
        return 'https://assets.example/' + key + '?name=' + filename;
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
      `INSERT INTO design_fixtures(id, group_name, kind, name, width_mm, depth_mm, height_mm, blend_key, thumbnail_key)
       VALUES ('fs62-test-fixture', '通用展具', 'counter', '测试展具', 1000, 500, 900,
         'fs62-fixtures/fs62-test-fixture/model.blend', 'fs62-fixtures/fs62-test-fixture/thumbnail.webp')`,
    );
    await pool.query(
      `INSERT INTO design_fixtures(id, group_name, kind, name, width_mm, depth_mm, height_mm)
       VALUES ('fs62-empty-fixture', '通用展具', 'counter', '缺少模型的展具', 1000, 500, 900)`,
    );
    const config = { designRenderer: { blenderExecutable: 'blender', assetsDirectory: '/app/fs62-renderer', enabled: true } } as never;
    await app.register(
      client =>
        registerClientDesignBomRoutes(
          client,
          pool,
          { eval: async () => 1, set: async () => 'OK' } as unknown as Redis,
          storage as never,
          config,
        ),
      {
        prefix: '/client',
      },
    );
    await app.register(client => registerDraftRoutes(client, pool, { eval: async () => 1 } as unknown as Redis, false, storage), {
      prefix: '/client',
    });
    await app.register(client => registerClientDesignRecordRoutes(client, pool, storage), {
      prefix: '/client',
    });
    await app.register(
      async admin => {
        registerAdminAuthorization(admin);
        await registerAdminDesignRecordRoutes(admin, pool, storage as never);
        await registerAdminDesignBomRoutes(admin, pool, storage as never);
        await registerAdminFixtureModelRoutes(admin, pool, storage as never);
      },
      { prefix: '/admin' },
    );

    const client = '/client/design/bom',
      admin = '/admin/design/bom/versions';
    const fixtureCatalog = await app.inject({ url: `/client/design/fixtures` });
    assert.equal(fixtureCatalog.statusCode, 200, fixtureCatalog.body);
    assert.equal(
      fixtureCatalog.json().data.models.find((model: { id: string }) => model.id === 'fs62-test-fixture').thumbnail,
      'https://assets.example/fs62-fixtures/fs62-test-fixture/thumbnail.webp',
    );
    failSigning = true;
    const failedFixtureCatalog = await app.inject({ url: `/client/design/fixtures` });
    assert.equal(failedFixtureCatalog.statusCode, 500, failedFixtureCatalog.body);
    failSigning = false;
    const filteredFixtureModels = await app.inject({
      url: '/admin/design/fixtures?groupName=%E9%80%9A%E7%94%A8%E5%B1%95%E5%85%B7',
      headers: { 'x-test-actor': 'admin' },
    });
    assert.equal(filteredFixtureModels.statusCode, 200, filteredFixtureModels.body);
    assert.deepEqual(
      filteredFixtureModels.json().data.items.map((item: { id: string }) => item.id),
      ['fs62-empty-fixture', 'fs62-test-fixture'],
    );
    const latestRenderingBeforeSave = await app.inject({
      url: `/client/design/renderings/latest?designId=${designId}`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(latestRenderingBeforeSave.statusCode, 200, latestRenderingBeforeSave.body);
    assert.equal(latestRenderingBeforeSave.json().data, null);
    const latestModelJobBeforeSubmit = await app.inject({
      url: `/client/design/model-jobs/latest?designId=${designId}&sourceHash=${'a'.repeat(64)}`,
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
    const path = '/client/design/records/' + designId;
    const headers = { 'x-test-actor': 'owner' };
    const stranger = { 'x-test-actor': 'other' };
    const manager = { 'x-test-actor': 'admin' };
    const payload = { name: '展台草稿', layout, draft: { entities: layout.walls }, conceptJobId: null, backgroundJobId: null };
    // A paused draft still belongs to the same user. Legacy routes must not bypass browser or revision checks.
    const draftId = randomUUID();
    await pool.query(
      `INSERT INTO design_records(id,user_id,status,source_type,request_id,saved_at,draft)
       VALUES ($1,$2,'draft','blank',$3,NULL,'{}')`,
      [draftId, owner, randomUUID()],
    );
    const draftPath = '/client/design/records/' + draftId;
    assert.equal((await app.inject({ url: draftPath, headers })).statusCode, 404);
    assert.equal((await app.inject({ method: 'PUT', url: draftPath, headers, payload })).statusCode, 404);
    assert.equal((await app.inject({ url: '/client/design/records', headers })).json().data.total, 0);
    const draftDetail = await app.inject({ url: '/admin/design/records/' + draftId, headers: manager });
    assert.equal(draftDetail.statusCode, 200, draftDetail.body);
    assert.equal(draftDetail.json().data.status, 'draft');
    assert.equal(draftDetail.json().data.draft, undefined);
    const draftRendering = designRenderingMultipart(draftId);
    for (const request of [
      { url: `${client}/versions`, headers, payload: { designId: draftId, name: '草稿', layout } },
      { url: '/client/design/model-jobs', headers, payload: { designId: draftId, sourceHash: 'a'.repeat(64), layout } },
      { url: '/client/design/renderings', headers: { ...headers, ...draftRendering.headers }, payload: draftRendering.payload },
    ]) {
      const blocked = await app.inject({ method: 'POST', ...request });
      assert.equal(blocked.statusCode, 404, blocked.body);
    }
    assert.equal(storedObjects.size, 0);
    assert.deepEqual((await pool.query('SELECT status,revision,draft FROM design_records WHERE id=$1', [draftId])).rows, [
      { status: 'draft', revision: 1, draft: {} },
    ]);
    assert.equal((await app.inject({ method: 'PUT', url: path, headers, payload })).statusCode, 404);
    await pool.query('INSERT INTO design_records(id,user_id,name,layout,draft) VALUES ($1,$2,$3,$4,$5)', [
      designId,
      owner,
      payload.name,
      layout,
      payload.draft,
    ]);
    assert.equal((await app.inject({ url: path, headers: stranger })).statusCode, 404);
    assert.equal((await app.inject({ url: '/client/design/records', headers: stranger })).json().data.total, 0);
    assert.equal((await app.inject({ url: '/client/design/records', headers })).json().data.items[0].revision, 1);
    const restored = await app.inject({ url: path, headers });
    assert.equal(restored.statusCode, 200, restored.body);
    assert.deepEqual(restored.json().data.draft, payload.draft);
    const adminDesign = '/admin/design/records/' + designId;
    assert.equal((await app.inject({ url: adminDesign, headers: { 'x-test-actor': 'viewer' } })).statusCode, 403);
    const inspected = await app.inject({ url: adminDesign, headers: manager });
    assert.equal(inspected.statusCode, 200, inspected.body);
    assert.equal(inspected.json().data.status, 'saved');
    const discardedId = randomUUID();
    await pool.query(
      "INSERT INTO design_records(id,user_id,status,saved_at,discarded_at,draft) VALUES ($1,$2,'discarded',NULL,now(),'{}')",
      [discardedId, owner],
    );
    for (const [status, id] of [
      ['saved', designId],
      ['draft', draftId],
      ['discarded', discardedId],
    ]) {
      const filtered = await app.inject({ url: '/admin/design/records?status=' + status + '&pageSize=1', headers: manager });
      assert.equal(filtered.statusCode, 200, filtered.body);
      const { items, total } = filtered.json().data;
      assert.equal(total, 1);
      assert.equal(items[0].designId, id);
      assert.equal(items[0].status, status);
    }
    assert.equal((await app.inject({ url: '/admin/design/records?status=unknown', headers: manager })).statusCode, 400);
    const savedOnly = await app.inject({ url: '/client/design/records?pageSize=1', headers });
    assert.equal(savedOnly.json().data.total, 1);
    assert.equal(savedOnly.json().data.items[0].designId, designId);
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
        {
          kind: 'wall',
          id: 'w2',
          name: '侧墙',
          width: 62,
          depth: 2480,
          x: 0,
          y: 0,
          bare: true,
          angle: 90,
          arches: [
            { span: 496, reach: 1984, offset: 0, side: -1, extra: 'ignored' },
            { span: -1, reach: 992, offset: 0 },
          ],
        },
        { kind: 'door', width: 992, depth: 62, x: 5800, y: 1200, angle: 90 },
        { kind: 'fixture', width: 600, depth: 300, x: 3000, y: 400, angle: 45, fixtureKind: 'counter' },
        { kind: 'fixture', id: 'f1' },
      ],
      faces: { w2: { style: 'launch', title: '限定', direction: 'front', image: 'data:image/svg+xml;base64,AAAA' } },
    };
    const browser = await app.inject({
      method: 'POST',
      url: '/client/design/drafts/browser',
      headers: { ...headers, 'x-design-browser': '1' },
      payload: {},
    });
    const scoped = { ...headers, 'x-design-browser': '1', cookie: browser.cookies.map(c => c.name + '=' + c.value).join('; ') };
    const edit = await app.inject({ method: 'POST', url: path + '/edit', headers: scoped, payload: { requestId: randomUUID() } });
    assert.equal(edit.statusCode, 200, edit.body);
    const copyId = edit.json().data.designId;
    const draftPreview = await app.inject({
      method: 'POST',
      url: `${client}/preview`,
      headers: scoped,
      payload: { draftId: copyId, layout },
    });
    assert.equal(draftPreview.statusCode, 200, draftPreview.body);
    const { productSystemId, productSystemCode, ...previewBom } = draftPreview.json().data;
    assert.equal(productSystemId, edit.json().data.productSystemId);
    assert.equal(productSystemCode, 'fs62_fabric');
    const expected = {
      expectedProductSystemId: productSystemId,
      expectedRuleVersion: previewBom.ruleVersion,
      expectedEngineVersion: previewBom.engineVersion,
    };
    const exportDraft = (params: object, draftId?: string) =>
      app.inject({ method: 'POST', url: `${client}/export`, headers: scoped, payload: { draftId, layout, name: '当前草稿', ...params } });
    assert.equal((await exportDraft({}, copyId)).statusCode, 400);
    assert.equal((await exportDraft(expected, copyId)).statusCode, 200);
    assert.equal((await exportDraft({ ...expected, expectedProductSystemId: randomUUID() }, copyId)).statusCode, 409);
    assert.equal((await exportDraft({ ...expected, expectedEngineVersion: 'old' }, copyId)).statusCode, 409);
    const copyPath = '/client/design/drafts/' + copyId;
    const patchCopy = () => app.inject({ method: 'PATCH', url: copyPath, headers: scoped, payload: { revision: 1, draft } });
    assert.equal((await patchCopy()).statusCode, 400);
    const sample = sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } });
    draft.artwork.product = 'data:image/webp;base64,' + (await sample.webp().toBuffer()).toString('base64');
    assert.equal((await patchCopy()).statusCode, 400);
    draft.faces.w2.image = 'data:image/png;base64,' + (await sample.png().toBuffer()).toString('base64');
    const patched = await patchCopy();
    assert.equal(patched.statusCode, 200, patched.body);
    assert.deepEqual(patched.json().data.draft, draft);
    const copyRendering = designRenderingMultipart(copyId, 2);
    const upload = await app.inject({
      method: 'POST',
      url: '/client/design/renderings',
      headers: { ...scoped, ...copyRendering.headers },
      payload: copyRendering.payload,
    });
    assert.equal(upload.statusCode, 200, upload.body);
    const draftLatest = '/client/design/renderings/latest?designId=' + copyId;
    assert.equal((await app.inject({ url: draftLatest, headers })).json().data, null);
    assert.equal((await app.inject({ url: draftLatest, headers: scoped })).json().data.id, upload.json().data.id);
    const source = 'e'.repeat(64);
    const model = (draftRevision: number) =>
      app.inject({
        method: 'POST',
        url: '/client/design/model-jobs',
        headers: scoped,
        payload: { designId: copyId, draftRevision, layout, sourceHash: source },
      });
    assert.equal((await model(1)).json().error.reason, 'DESIGN_DRAFT_CONFLICT');
    const job = await model(2);
    assert.equal(job.statusCode, 200, job.body);
    const latest = '/client/design/model-jobs/latest?sourceHash=' + source + '&designId=' + copyId;
    assert.equal((await app.inject({ url: latest, headers })).json().data, null);
    assert.equal((await app.inject({ url: latest, headers: scoped })).json().data.id, job.json().data.id);
    const saveResult = await app.inject({
      method: 'POST',
      url: copyPath + '/save',
      headers: scoped,
      payload: { revision: 2, target: 'update', name: payload.name },
    });
    assert.equal(saveResult.statusCode, 200, saveResult.body);
    assert.equal((await exportDraft(expected, copyId)).statusCode, 404);
    assert.equal((await model(2)).json().error.reason, 'DESIGN_DRAFT_NOT_EDITABLE');
    assert.equal(
      (await pool.query('SELECT design_id FROM design_model_jobs WHERE id=$1', [job.json().data.id])).rows[0].design_id,
      designId,
    );
    assert.equal(
      (await pool.query('SELECT design_id FROM design_render_versions WHERE id=$1', [upload.json().data.id])).rows[0].design_id,
      designId,
    );
    assert.equal((await pool.query('SELECT revision FROM design_records WHERE id=$1', [designId])).rows[0].revision, 2);
    const savedRendering = await app.inject({ url: '/client/design/renderings/latest?designId=' + designId, headers });
    assert.deepEqual(savedRendering.json().data, upload.json().data);
    assert.equal((await app.inject({ url: draftLatest, headers: scoped })).json().data, null);
    const listed = await app.inject({ url: '/client/design/records', headers });
    assert.equal(listed.statusCode, 200, listed.body);
    const summary = listed.json().data.items.find((item: { designId: string }) => item.designId === designId);
    assert.deepEqual(summary.preview, {
      width: 6000,
      depth: 3000,
      blocks: [
        { kind: 'wall', width: 1984, depth: 62, x: 0, y: 2938 },
        {
          kind: 'wall',
          width: 62,
          depth: 2480,
          x: 0,
          y: 0,
          bare: true,
          angle: 90,
          arches: [{ span: 496, reach: 1984, offset: 0, side: -1 }],
        },
        { kind: 'door', width: 992, depth: 62, x: 5800, y: 1200, angle: 90 },
        { kind: 'fixture', width: 600, depth: 300, x: 3000, y: 400, angle: 45, fixtureKind: 'counter' },
      ],
    });
    assert.ok(!('draft' in summary) && !('layout' in summary));
    const savedDraft = (await pool.query('SELECT draft FROM design_records WHERE id=$1', [designId])).rows[0].draft;
    assert.match(savedDraft.artwork.product, /^design-asset:/);
    assert.match(savedDraft.faces.w2.image, /^design-asset:/);
    assert.deepEqual((await app.inject({ url: path, headers })).json().data.draft, draft);
    const artworkDetail = await app.inject({ url: adminDesign, headers: manager });
    assert.equal(artworkDetail.statusCode, 200, artworkDetail.body);
    const { artwork, backgroundJobId } = artworkDetail.json().data;
    assert.equal(backgroundJobId, null);
    assert.equal(artwork.source, 'official');
    assert.equal(artwork.brand, 'Kiri');
    assert.equal(artwork.logo, '');
    assert.equal(artwork.product, draft.artwork.product);
    assert.equal(artwork.templates.find((item: { key: string }) => item.key === artwork.style).name, '极简杂志');
    assert.deepEqual(artwork.faces, [
      { id: 'w1', name: '背墙', direction: 'back' },
      { id: 'w2', name: '侧墙', direction: 'front', title: '限定', style: 'launch', image: draft.faces.w2.image },
    ]);
    const found = await app.inject({ url: '/admin/design/records?designId=' + designId, headers: manager });
    assert.equal(found.statusCode, 200, found.body);
    assert.equal(found.json().data.total, 1);
    assert.ok(!('preview' in found.json().data.items[0]));
    const unavailableFixtureJob = await app.inject({
      method: 'POST',
      url: `/client/design/model-jobs`,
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
      url: `/client/design/model-jobs`,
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
      "SELECT layout->'fixtures'->0->>'kind' AS kind FROM design_model_jobs WHERE id = $1",
      [fixtureModelJob.json().data.id],
    );
    assert.equal(storedFixtureLayout.rows[0]?.kind, 'counter');
    const sourceHash = 'a'.repeat(64);
    const structureJob = await app.inject({
      method: 'POST',
      url: `/client/design/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash, layout, modelType: 'structure' },
    });
    assert.equal(structureJob.statusCode, 200, structureJob.body);
    const repeatedStructureJob = await app.inject({
      method: 'POST',
      url: `/client/design/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: {
        designId,
        sourceHash,
        modelType: 'structure',
        layout: { ...layout, fixtures: [{ name: '柜台', x: 0, y: 0, width: 1000, depth: 500 }] },
        artworkFiles: { 'w1-front': 'aGVsbG8=' },
      },
    });
    assert.equal(repeatedStructureJob.statusCode, 200, repeatedStructureJob.body);
    assert.equal(repeatedStructureJob.json().data.id, structureJob.json().data.id);
    await pool.query("UPDATE design_model_jobs SET status = 'failed' WHERE id = $1", [structureJob.json().data.id]);
    const retriedStructureJob = await app.inject({
      method: 'POST',
      url: `/client/design/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash, layout, modelType: 'structure' },
    });
    assert.equal(retriedStructureJob.statusCode, 200, retriedStructureJob.body);
    assert.notEqual(retriedStructureJob.json().data.id, structureJob.json().data.id);
    const changedStructureJob = await app.inject({
      method: 'POST',
      url: `/client/design/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash: 'b'.repeat(64), layout: { ...layout, width: 5000 }, modelType: 'structure' },
    });
    assert.equal(changedStructureJob.statusCode, 200, changedStructureJob.body);
    assert.notEqual(changedStructureJob.json().data.id, structureJob.json().data.id);
    const latestStructureJob = await app.inject({
      url: `/client/design/model-jobs/latest?designId=${designId}&sourceHash=${sourceHash}&modelType=structure`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(latestStructureJob.statusCode, 200, latestStructureJob.body);
    assert.equal(latestStructureJob.json().data.modelType, 'structure');
    assert.equal(latestStructureJob.json().data.sourceHash, sourceHash);
    assert.equal(latestStructureJob.json().data.previews, null);
    const latestVisualJob = await app.inject({
      url: `/client/design/model-jobs/latest?designId=${designId}&sourceHash=${sourceHash}&modelType=full`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(latestVisualJob.statusCode, 200, latestVisualJob.body);
    assert.equal(latestVisualJob.json().data, null);
    const visualJob = await app.inject({
      method: 'POST',
      url: `/client/design/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash, layout },
    });
    assert.equal(visualJob.statusCode, 200, visualJob.body);
    const repeatedVisualJob = await app.inject({
      method: 'POST',
      url: `/client/design/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash, layout },
    });
    assert.equal(repeatedVisualJob.statusCode, 200, repeatedVisualJob.body);
    assert.equal(repeatedVisualJob.json().data.id, visualJob.json().data.id);
    const artworkJob = await app.inject({
      method: 'POST',
      url: `/client/design/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash, layout, preview_faces: { 'w1-front': '品牌画面' }, artworkFiles: { 'w1-front': 'aGVsbG8=' } },
    });
    assert.equal(artworkJob.statusCode, 200, artworkJob.body);
    assert.notEqual(artworkJob.json().data.id, visualJob.json().data.id);
    const repeatedArtworkJob = await app.inject({
      method: 'POST',
      url: `/client/design/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash, layout, preview_faces: { 'w1-front': '品牌画面' }, artworkFiles: { 'w1-front': 'aGVsbG8=' } },
    });
    assert.equal(repeatedArtworkJob.statusCode, 200, repeatedArtworkJob.body);
    assert.equal(repeatedArtworkJob.json().data.id, artworkJob.json().data.id);
    const separateDesignId = randomUUID();
    await pool.query('INSERT INTO design_records(id,user_id) VALUES ($1,$2)', [separateDesignId, owner]);
    const separateDesign = await app.inject({
      method: 'POST',
      url: `/client/design/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId: separateDesignId, sourceHash, layout, modelType: 'structure' },
    });
    assert.equal(separateDesign.statusCode, 200, separateDesign.body);
    assert.notEqual(separateDesign.json().data.id, retriedStructureJob.json().data.id);
    const structureList = await app.inject({
      url: `/admin/design/model-jobs?designId=${designId}&modelType=structure`,
      headers: { 'x-test-actor': 'admin' },
    });
    assert.equal(structureList.statusCode, 200, structureList.body);
    assert.equal(structureList.json().data.total, 3);
    for (const item of structureList.json().data.items) {
      assert.equal(item.designId, designId);
      assert.equal(item.modelType, 'structure');
    }
    const changedArtworkJob = await app.inject({
      method: 'POST',
      url: `/client/design/model-jobs`,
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
      url: `/client/design/model-jobs`,
      headers: { 'x-test-actor': 'owner' },
      payload: { designId, sourceHash: 'b'.repeat(64), layout: { ...layout, width: 5000 } },
    });
    assert.equal(changedVisualJob.statusCode, 200, changedVisualJob.body);
    assert.notEqual(changedVisualJob.json().data.id, visualJob.json().data.id);
    const preview = await app.inject({ method: 'POST', url: `${client}/preview`, payload: { layout } });
    const rotated = {
      ...layout,
      walls: [{ ...layout.walls[0], angle: 135 }],
      doors: [{ name: '门', x: 2000, y: 0, height: 2480, angle: 225 }],
      fixtures: [{ name: '展具', x: 4000, y: 0, width: 1200, depth: 560, angle: 315 }],
    };
    const rotatedPreview = await app.inject({ method: 'POST', url: `${client}/preview`, payload: { layout: rotated } });
    assert.equal(rotatedPreview.statusCode, 200, rotatedPreview.body);
    assert.equal(preview.statusCode, 200, preview.body);
    const savedPreview = await app.inject({ method: 'POST', url: `${client}/preview`, headers, payload: { designId, layout } });
    assert.equal(savedPreview.statusCode, 200, savedPreview.body);
    assert.deepEqual(savedPreview.json().data, preview.json().data);
    assert.deepEqual(draftPreview.json().data, preview.json().data);
    const nonStandardLayout = { ...layout, walls: [{ ...layout.walls[0], length: 1000 }] };
    const nonStandardPreview = await app.inject({
      method: 'POST',
      url: `${client}/preview`,
      headers,
      payload: { designId, layout: nonStandardLayout },
    });
    assert.equal(nonStandardPreview.statusCode, 200, nonStandardPreview.body);
    assert.equal(
      nonStandardPreview.json().data.issues.find((i: { severity: string }) => i.severity === 'error')?.code,
      'FS62_WALL_UNSUPPORTED',
    );
    for (const [url, payload] of [
      [`${client}/versions`, { designId, name: '非标方案', layout: nonStandardLayout }],
      [`${client}/export`, { designId, name: '非标方案', layout: nonStandardLayout, ...expected }],
    ] as const) {
      const blocked = await app.inject({ method: 'POST', url, headers, payload });
      assert.equal(blocked.statusCode, 400, blocked.body);
      assert.equal(blocked.json().error.reason, 'DESIGN_BOM_RULES_INVALID');
      assert.equal(blocked.json().error.details.errors[0].code, 'FS62_WALL_UNSUPPORTED');
    }
    const denied = await app.inject({ method: 'POST', url: `${client}/preview`, headers: stranger, payload: { designId, layout } });
    assert.equal(denied.statusCode, 404);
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
    assert.deepEqual(version.bom, previewBom);
    assert.equal(version.id, repeat.json().data.id);
    assert.equal(version.revision, 1);
    const second = await save('owner', 4000);
    assert.equal(second.statusCode, 200, second.body);
    assert.equal(second.json().data.revision, 2);
    const renderingRequest = designRenderingMultipart(designId);
    const rendering = await app.inject({
      method: 'POST',
      url: `/client/design/renderings`,
      headers: { ...renderingRequest.headers, 'x-test-actor': 'owner' },
      payload: renderingRequest.payload,
    });
    assert.equal(rendering.statusCode, 200, rendering.body);
    assert.deepEqual(Object.keys(rendering.json().data.images).sort(), ['front', 'left', 'right']);
    assert.equal([...storedObjects.keys()].filter(key => key.includes('/fs62-renderings/')).length, 6);
    const latestRendering = await app.inject({
      url: `/client/design/renderings/latest?designId=${designId}`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(latestRendering.statusCode, 200, latestRendering.body);
    assert.equal(
      (await app.inject({ url: `/client/design/renderings/latest?designId=${designId}`, headers: { 'x-test-actor': 'other' } })).statusCode,
      404,
    );
    assert.equal(
      (
        await app.inject({
          url: `/client/design/model-jobs/latest?designId=${designId}&sourceHash=${sourceHash}`,
          headers: { 'x-test-actor': 'other' },
        })
      ).statusCode,
      404,
    );
    assert.equal((await save('other')).statusCode, 404);
    const ownedFile = `${client}/versions/${version.id}/export`;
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
      [`${admin}/${version.id}/export`, 'admin'],
    ] as const) {
      const file = await app.inject({ url, headers: { 'x-test-actor': actor } });
      assert.equal(file.statusCode, 200);
      assert.match(String(file.headers['content-type']), /spreadsheetml/);
      assert.equal(file.rawPayload.subarray(0, 2).toString(), 'PK');
    }

    const rulesUrl = '/admin/design/bom/rules';
    const urlFor = (suffix = '') => rulesUrl + suffix + '?productSystem=fs62_fabric';
    const adminHeaders = { 'x-test-actor': 'admin' };
    const systems = await app.inject({ url: rulesUrl + '/systems', headers: adminHeaders });
    assert.equal(systems.statusCode, 200, systems.body);
    const fabric = systems.json().data.find((s: { productSystemCode: string }) => s.productSystemCode === 'fs62_fabric');
    assert.equal(fabric.schemaVersion, 2);
    assert.equal(fabric.cases.length, 12);
    assert.equal(fabric.initialized, true);
    const fabricSystemId = fabric.id as string;
    const filteredRecords = await app.inject({
      url: `/admin/design/records?productSystemId=${fabricSystemId}`,
      headers: adminHeaders,
    });
    assert.equal(filteredRecords.statusCode, 200, filteredRecords.body);
    assert.ok(filteredRecords.json().data.items.some((item: { designId: string }) => item.designId === designId));
    const foreignRecords = await app.inject({
      url: `/admin/design/records?productSystemId=${randomUUID()}`,
      headers: adminHeaders,
    });
    assert.equal(foreignRecords.statusCode, 200, foreignRecords.body);
    assert.equal(foreignRecords.json().data.total, 0);
    const filteredBoms = await app.inject({
      url: `${admin}?productSystemId=${fabricSystemId}`,
      headers: adminHeaders,
    });
    assert.equal(filteredBoms.statusCode, 200, filteredBoms.body);
    assert.equal(filteredBoms.json().data.total, 2);
    const foreignBoms = await app.inject({
      url: `${admin}?productSystemId=${randomUUID()}`,
      headers: adminHeaders,
    });
    assert.equal(foreignBoms.statusCode, 200, foreignBoms.body);
    assert.equal(foreignBoms.json().data.total, 0);
    assert.equal((await app.inject({ url: rulesUrl + '?productSystem=missing', headers: adminHeaders })).statusCode, 409);
    const readRules = await app.inject({ url: urlFor(), headers: { 'x-test-actor': 'viewer' } });
    assert.equal(readRules.statusCode, 200, readRules.body);
    const ruleVersion = readRules.json().data;
    assert.equal(ruleVersion.version, 2);
    assert.deepEqual(ruleVersion.settings, defaultFs62BomRules.settings);
    const writeRules = (expectedVersion: number, settings: unknown, actor = 'admin', expectedRevision = 0) =>
      app.inject({
        method: 'PUT',
        url: urlFor('/draft'),
        headers: { 'x-test-actor': actor },
        payload: { expectedVersion, expectedRevision, settings, description: '测试发布' },
      });
    const action = (suffix: string, expectedVersion: number, expectedRevision: number, extra: object = {}, actor = 'admin') =>
      app.inject({
        method: 'POST',
        url: urlFor('/' + suffix),
        headers: { 'x-test-actor': actor },
        payload: { expectedVersion, expectedRevision, ...extra },
      });
    const release = async (expectedVersion: number, revision: number) => {
      const response = await action('validate', expectedVersion, revision);
      return action('publish', expectedVersion, revision, { confirmed: true, reviewToken: response.json().data?.reviewToken ?? 'expired' });
    };
    const material = { kind: 'material', per: 'wall', sku: 'FS62-TEST', name: '墙体补充配件', spec: '测试规格', quantity: 3, unit: '套' };
    const configured = { ...ruleVersion.settings, deckMm: 21, rules: [material, { kind: 'review', per: 'door', name: '检查门锁' }] };
    assert.equal((await writeRules(2, configured, 'viewer')).statusCode, 403);
    assert.equal((await writeRules(2, { ...configured, rules: [{ ...material, quantity: 0 }] })).statusCode, 400);
    const invalid = await writeRules(2, { ...configured, archOutsideGraphicMm: 500 });
    assert.equal(invalid.statusCode, 200, invalid.body);
    const previous = invalid.json().data.revision;
    assert.equal((await release(2, previous)).statusCode, 400);
    const updates = await Promise.all([writeRules(2, configured, 'admin', previous), writeRules(2, configured, 'admin', previous)]);
    assert.deepEqual(updates.map(response => response.statusCode).sort(), [200, 409], updates.map(response => response.body).join('\n'));
    const rev = updates.find(response => response.statusCode === 200)!.json().data.revision;
    assert.equal((await release(2, previous)).statusCode, 409);
    assert.equal((await action('publish', 2, rev, { confirmed: true, reviewToken: 'expired' }, 'viewer')).statusCode, 403);
    assert.equal((await action('publish', 2, rev)).statusCode, 400);
    const validation = await action('validate', 2, rev);
    assert.equal(validation.statusCode, 200, validation.body);
    assert.deepEqual(validation.json().data.errors, []);
    assert.equal((await action('publish', 2, rev, { confirmed: true, reviewToken: 'expired' })).statusCode, 409);
    assert.equal(validation.json().data.warnings[0].severity, 'warning');
    for (const [source, id] of [
      ['design', designId],
      ['bom', version.id],
      ['case', '1'],
    ]) {
      const simulation = await action('simulate', 2, rev, { source, id });
      assert.equal(simulation.statusCode, 200, simulation.body);
      assert.equal(simulation.json().data.current.ruleVersion, 2);
      assert.equal(simulation.json().data.draft.ruleVersion, 3);
      assert.ok(simulation.json().data.draft.rows[0].basis.length);
    }
    assert.equal((await app.inject({ url: urlFor(), headers: adminHeaders })).json().data.version, 2);
    const submitModel = (modelType: 'full' | 'structure') =>
      app.inject({
        method: 'POST',
        url: '/client/design/model-jobs',
        headers: { 'x-test-actor': 'owner' },
        payload: { designId, sourceHash, layout, modelType },
      });
    const beforeRelease = (await submitModel('structure')).json().data.id;
    const published = await release(2, rev);
    assert.equal(published.statusCode, 200, published.body);
    const oldExport = await exportDraft(expected);
    assert.equal(oldExport.statusCode, 409, oldExport.body);
    assert.equal(oldExport.json().error.reason, 'DESIGN_BOM_PREVIEW_CHANGED');
    assert.equal((await app.inject({ url: urlFor('/draft'), headers: adminHeaders })).json().data, null);
    const stale = await app.inject({
      url: `/client/design/model-jobs/latest?designId=${designId}&sourceHash=${sourceHash}&modelType=structure`,
      headers: { 'x-test-actor': 'owner' },
    });
    assert.equal(stale.json().data, null);
    const versionOf = async (id: string) =>
      (await pool.query("SELECT layout->'ruleVersion' AS version FROM design_model_jobs WHERE id = $1", [id])).rows[0].version;
    assert.equal(await versionOf(beforeRelease), 2);
    for (const type of ['structure', 'full'] as const) {
      const job = await submitModel(type);
      assert.equal(job.statusCode, 200, job.body);
      assert.equal(await versionOf(job.json().data.id), 3);
    }
    const changedPreview = await app.inject({ method: 'POST', url: `${client}/preview`, payload: { layout } });
    assert.equal(changedPreview.statusCode, 200, changedPreview.body);
    const changed = changedPreview.json().data;
    assert.equal(changed.ruleVersion, 3);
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
      [`${client}/export`, 3],
      [ownedFile, 2],
    ] as const) {
      const file = await app.inject({
        url,
        ...(expectedRule === 3
          ? { method: 'POST' as const, payload: { layout, name: '当前草稿', ...expected, expectedRuleVersion: changed.ruleVersion } }
          : {}),
        headers: { 'x-test-actor': 'owner' },
      });
      assert.equal(file.statusCode, 200, file.body);
      const workbook = await new ExcelJS.Workbook().xlsx.read(Readable.from([file.rawPayload]));
      const sheet = workbook.getWorksheet('方案清单');
      assert.match(sheet?.getCell('A3').text ?? '', new RegExp(`规则 v${expectedRule}`));
      if (expectedRule === 3) assert.ok(sheet?.getColumn(1).values?.includes(material.sku));
      else assert.ok(!sheet?.getColumn(1).values?.includes(material.sku));
    }
    const savedAfterRuleChange = await save('owner', 4000);
    assert.equal(savedAfterRuleChange.statusCode, 200, savedAfterRuleChange.body);
    assert.equal(savedAfterRuleChange.json().data.revision, 3);
    assert.equal(savedAfterRuleChange.json().data.bom.ruleVersion, 3);

    const edited = await writeRules(3, { ...configured, rules: [{ ...material, quantity: 5 }] });
    assert.equal(edited.statusCode, 200, edited.body);
    assert.equal((await release(3, edited.json().data.revision)).statusCode, 200);
    const editedPreview = await app.inject({ method: 'POST', url: `${client}/preview`, payload: { layout } });
    assert.equal(editedPreview.statusCode, 200, editedPreview.body);
    assert.equal(editedPreview.json().data.rows.find((row: { sku: string }) => row.sku === material.sku)?.qty, 5);
    assert.equal((await exportDraft({ ...expected, expectedRuleVersion: changed.ruleVersion })).statusCode, 409);
    const updatedDraft = await exportDraft({ ...expected, expectedRuleVersion: editedPreview.json().data.ruleVersion });
    const archived = await app.inject({ url: `${client}/versions/${savedAfterRuleChange.json().data.id}/export`, headers });
    for (const [response, quantity] of [
      [updatedDraft, 5],
      [archived, 3],
    ] as const) {
      assert.equal(response.statusCode, 200, response.body);
      const book = await new ExcelJS.Workbook().xlsx.read(Readable.from([response.rawPayload]));
      const sheet = book.getWorksheet('方案清单')!;
      const entry = sheet.getRows(5, sheet.rowCount - 4)?.find(row => row.getCell(1).text === material.sku);
      assert.equal(entry?.getCell(4).value, quantity);
    }
    const removed = await writeRules(4, { ...configured, rules: [] });
    assert.equal(removed.statusCode, 200, removed.body);
    assert.equal((await release(4, removed.json().data.revision)).statusCode, 200);
    const restoredRules = await action('versions/1/restore', 5, 0);
    assert.equal(restoredRules.statusCode, 200, restoredRules.body);
    assert.deepEqual(restoredRules.json().data.settings, defaultFs62BomRules.settings);
    const history = await app.inject({ url: urlFor('/versions'), headers: adminHeaders });
    assert.equal(history.json().data.length, 5);
    assert.equal(
      (
        await app.inject({
          method: 'DELETE',
          url: urlFor('/draft') + '&expectedVersion=5&expectedRevision=' + restoredRules.json().data.revision,
          headers: adminHeaders,
        })
      ).statusCode,
      200,
    );
    const afterRemoval = await app.inject({ method: 'POST', url: `${client}/preview`, payload: { layout } });
    assert.equal(afterRemoval.statusCode, 200, afterRemoval.body);
    assert.equal(afterRemoval.json().data.ruleVersion, 5);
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

    // A label alone must not activate a renderer. Never use FS62 for an unrelated product.
    const otherSystem = randomUUID();
    await pool.query(
      `INSERT INTO dictionary_items (id,dictionary_id,item_value,item_label)
      SELECT $1,id,'unsupported_test','FS62' FROM dictionaries WHERE code='product_system'`,
      [otherSystem],
    );
    await pool.query('UPDATE design_records SET product_system_id=$1 WHERE id=$2', [otherSystem, designId]);
    for (const [url, body] of [
      [`${client}/preview`, { designId, layout }],
      [`${client}/export`, { designId, layout, name: 'test', ...expected }],
      [`${client}/versions`, { designId, layout, name: 'test' }],
      ['/client/design/model-jobs', { designId, layout, sourceHash: 'b'.repeat(64) }],
    ] as const) {
      const rejected = await app.inject({ method: 'POST', url, headers, payload: body });
      assert.equal(rejected.statusCode, 409, rejected.body);
      assert.equal(rejected.json().error.reason, 'DESIGN_PRODUCT_SYSTEM_UNSUPPORTED');
    }
    const pendingId = changedVisualJob.json().data.id;
    const ticketUrl = `/client/design/model-jobs/${pendingId}/events-ticket`;
    assert.equal((await app.inject({ method: 'POST', url: ticketUrl, headers: { 'x-test-actor': 'other' } })).statusCode, 404);
    const ticket = await app.inject({ method: 'POST', url: ticketUrl, headers });
    assert.equal(ticket.statusCode, 200, ticket.body);
    assert.ok(ticket.json().data.ticket);
    const statuses: string[] = [];
    await assert.rejects(
      processDesignModelJob(pool, storage as never, {} as never, pendingId, async (id, status) => {
        assert.equal(id, pendingId);
        statuses.push(status);
      }),
      {
        reason: 'DESIGN_PRODUCT_SYSTEM_UNSUPPORTED',
      },
    );
    assert.deepEqual(statuses, ['running', 'failed']);
    const failed = await pool.query('SELECT status,error_code FROM design_model_jobs WHERE id=$1', [pendingId]);
    assert.deepEqual(failed.rows, [{ status: 'failed', error_code: 'DESIGN_PRODUCT_SYSTEM_UNSUPPORTED' }]);
    // Archived workbooks use the stored rows, independent of the currently installed calculator.
    assert.equal((await app.inject({ url: ownedFile, headers })).statusCode, 200);
  },
);
