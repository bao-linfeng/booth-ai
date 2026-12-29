import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { deleteFixtureModel, setBlend } from '../../src/modules/design/fixtures/service.js';
import { createDesignModelJob, getDesignModelJob, getLatestDesignModelJob } from '../../src/modules/design/models/model-jobs.js';
import { claimRender, settleRender } from '../../src/modules/design/models/render-execution.js';
import { defaultFs62BomRules } from '../../src/modules/design/product-systems/fs62/bom-rules.js';
import { fs62Renderer } from '../../src/modules/design/product-systems/fs62/model.js';
import { deleteDesignRendererAsset, replaceDesignRendererAsset } from '../../src/modules/design/renderer-assets/service.js';
import { projectTestPool, seedRenderAssets } from '../helpers/project-fixtures.js';

test(
  'pinned jobs survive resource changes, new previews use current versions and previous files stay available',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const adminId = randomUUID(),
      user = randomUUID(),
      design = randomUUID();
    await pool.query("INSERT INTO users(id,external_user_id,username) VALUES($1,1,'render-test')", [user]);
    await pool.query("INSERT INTO admins(id,external_user_id,username) VALUES($1,1,'render-admin')", [adminId]);
    await pool.query('INSERT INTO design_records(id,user_id) VALUES ($1,$2)', [design, user]);
    await seedRenderAssets(pool);
    await pool.query(`INSERT INTO design_fixtures(id,group_name,kind,name,width_mm,depth_mm,height_mm,blend_key)
    VALUES ('counter','通用展具','counter','desk',1000,500,900,'v1/desk')`);
    const objects = new Set(['v1/scene', 'v1/library', 'v1/desk']);
    const storage = {
      async putBuffer(key: string) {
        objects.add(key);
      },
      async getBuffer() {
        return Buffer.from('data');
      },
      async deleteObject(key: string) {
        objects.delete(key);
      },
      async signDownload(key: string) {
        return 'https://assets.example/' + key;
      },
    };
    const config = { enabled: true, assetsDirectory: '.', blenderExecutable: 'blender', bridgeTokenFile: '', bridgeUrl: '' };
    const layout = {
      width: 3000,
      depth: 3000,
      height: 2495,
      columns: [],
      doors: [],
      walls: [{ id: 'rear', name: 'Rear', x: 0, y: 0, length: 992, thickness: 62, angle: 0 }],
      fixtures: [{ name: 'Desk', x: 0, y: 0, width: 1000, depth: 500, modelId: 'counter' }],
    };
    const hash = 'a'.repeat(64);
    const submit = (type: 'full' | 'structure' = 'full') =>
      createDesignModelJob(pool, user, design, hash, layout, type, config, { previewFaces: {}, artworkFiles: {} });
    const latest = () => getLatestDesignModelJob(pool, storage, design, user, hash);
    const change = (key: string, category: 'scene' | 'parts-library' | 'stl') =>
      replaceDesignRendererAsset(pool, storage, { key, category, filename: key, buffer: Buffer.from('data'), adminId });
    const first = await submit();
    const original = await latest();
    assert.ok(original?.resourceVersion);
    assert.equal(original.resourcesChanged, false);
    assert.equal(JSON.stringify(original).includes('v1/'), false);
    await change('stl:unrelated', 'stl');
    assert.equal((await submit()).id, first.id);
    await change('scene', 'scene');
    assert.equal((await latest())?.resourcesChanged, true);
    assert.ok(objects.has('v1/scene'));
    const second = await submit();
    assert.notEqual(second.id, first.id);
    assert.notEqual((await latest())?.resourceVersion, original.resourceVersion);
    await change('parts-library', 'parts-library');
    assert.equal((await latest())?.resourcesChanged, true);
    const third = await submit();
    assert.notEqual(third.id, second.id);
    const structure = await submit('structure');
    const fixture = await setBlend(pool, storage, 'counter', Buffer.from('new'));
    assert.notEqual(fixture.blendKey, 'v1/desk');
    assert.ok(objects.has('v1/desk'));
    assert.equal((await latest())?.resourcesChanged, true);
    assert.equal((await submit('structure')).id, structure.id);
    const current = await submit();
    assert.notEqual(current.id, third.id);
    assert.equal((await latest())?.resourcesChanged, false);

    // Inspect what the real bridge transport signs after replacement, without running Blender.
    const job = await claimRender(pool, first.id, 0, config);
    assert.ok(job);
    const work = await mkdtemp(join(tmpdir(), 'render-inputs-'));
    t.after(() => rm(work, { recursive: true, force: true }));
    const bridgeTokenFile = join(work, 'bridge');
    await writeFile(bridgeTokenFile, randomUUID());
    const payloads: { rendererAssets: Record<string, string>; blendUrls: Record<string, string> }[] = [];
    t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
      payloads.push(JSON.parse(String(init.body)));
      return new Response(null, { status: 429 });
    });
    await assert.rejects(
      fs62Renderer.render(
        pool,
        storage,
        { ...config, bridgeUrl: 'https://bridge.example', bridgeTokenFile },
        job,
        work,
        async () => defaultFs62BomRules,
      ),
      { code: 'FS62_RENDER_BUSY' },
    );
    assert.deepEqual(payloads[0]?.rendererAssets, {
      scene: 'https://assets.example/v1/scene',
      'parts-library': 'https://assets.example/v1/library',
    });
    assert.deepEqual(payloads[0]?.blendUrls, { counter: 'https://assets.example/v1/desk' });
    assert.ok(await claimRender(pool, current.id, 0, config));
    const previews = { front: 'front.png', left: 'left.png', right: 'right.png' };
    await settleRender(pool, { id: current.id, version: 0 }, 'succeeded', null, 0, false, 'delivered.glb', previews);
    assert.equal((await submit()).id, current.id);
    await change('stl:FS62-992x992', 'stl');
    assert.notEqual((await submit()).id, current.id);
    await deleteFixtureModel(pool, storage, 'counter');
    await deleteDesignRendererAsset(pool, storage, 'scene');
    assert.ok(objects.has(fixture.blendKey!));
    const history = await getDesignModelJob(pool, storage, current.id, user);
    assert.equal(history.modelUrl, 'https://assets.example/delivered.glb');
    assert.equal(history.resourcesChanged, true);
    await assert.rejects(submit(), { reason: 'FIXTURE_MODEL_UNAVAILABLE' });
    await assert.rejects(submit('structure'), { reason: 'FS62_RENDERER_UNAVAILABLE' });
  },
);
