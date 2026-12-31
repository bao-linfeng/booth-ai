import sharp from 'sharp';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { processLayoutJob } from '../../src/modules/design/layouts/jobs.js';
import { loadDesign, listDesigns } from '../../src/modules/design/records/designs.js';
import { saveDesignBom } from '../../src/modules/design/bom/bom-versions.js';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Redis } from 'ioredis';
import { registerDraftRoutes } from '../../src/http/client/design/drafts/index.js';
import { registerClientDesignRecordRoutes } from '../../src/http/client/design/records/index.js';
import type { Principal } from '../../src/modules/identity/principal.js';
import { contractApp } from '../helpers/http-app.js';
import { projectTestPool } from '../helpers/project-fixtures.js';
import { readyTemplate } from '../helpers/promotion-fixture.js';

async function setup(t: import('node:test').TestContext, onUpload?: () => Promise<void>) {
  const pool = await projectTestPool(t);
  const a = randomUUID(),
    b = randomUUID();
  await pool.query("INSERT INTO users(id,external_user_id,username) VALUES($1,1,'draft-a'),($2,2,'draft-b')", [a, b]);
  const app = contractApp();
  t.after(() => app.close());
  app.decorateRequest('principal', null);
  app.addHook('onRequest', async request => {
    const localId = request.headers.actor;
    if (localId) request.principal = { site: 'client', localId } as Principal;
  });
  const objects = new Map<string, Buffer>();
  await registerDraftRoutes(app, pool, { eval: async () => 1, publish: async () => 0 } as unknown as Redis, true, {
    signDownloadWithName: async (key, name) => 'https://storage.test/' + key + '/' + name,
    putBuffer: async (key, bytes) => {
      objects.set(key, Buffer.from(bytes));
      await onUpload?.();
    },
    getBuffer: async key => objects.get(key)!,
    signDownload: async key => `https://storage.test/${key}`,
  });
  await registerClientDesignRecordRoutes(app, pool, { getBuffer: async key => objects.get(key)! });
  function call(actor: string, cookie: string, suffix: string, payload?: object) {
    return app.inject({
      method: payload ? (/^\/[0-9a-f-]{36}$/.test(suffix) ? 'PATCH' : 'POST') : 'GET',
      url: suffix.startsWith('/records/') ? '/design' + suffix : '/design/drafts' + suffix,
      headers: { actor, cookie, 'x-design-browser': '1' },
      payload,
    });
  }
  async function init(actor: string) {
    const response = await call(actor, '', '/browser', {});
    assert.equal(response.json().data.ready, false);
    assert.equal(response.cookies.length, 2);
    assert.ok(response.cookies.every(c => c.httpOnly && c.secure));
    const cookie = response.cookies.map(c => c.name + '=' + c.value).join('; ');
    assert.equal((await call(actor, cookie, '/browser', {})).json().data.ready, true);
    assert.equal((await call(actor, cookie, '/current')).json().data, null);
    return cookie;
  }
  return { a, b, app, pool, init, call, objects };
}
test(
  'unsupported drafts remain readable and discardable but reject edits and saves',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const { pool, a, init, call } = await setup(t);
    const browser = await init(a);
    const draft = (await call(a, browser, '', { sourceType: 'blank', requestId: randomUUID() })).json().data;
    assert.equal(draft.productSystemCode, 'fs62_fabric');
    await pool.query("UPDATE dictionary_items SET item_value='other_system' WHERE id=$1", [draft.productSystemId]);
    const path = '/' + draft.designId;
    assert.equal((await call(a, browser, path)).json().data.productSystemCode, null);
    const revision = draft.revision;
    for (const response of [
      await call(a, browser, path, { revision, draft: { entities: [] } }),
      await call(a, browser, path + '/save', { revision, name: 'Other', target: 'new' }),
    ]) {
      assert.equal(response.statusCode, 409, response.body);
      assert.equal(response.json().error.reason, 'DESIGN_PRODUCT_SYSTEM_UNSUPPORTED');
    }
    assert.equal((await call(a, browser, path + '/discard', { revision })).statusCode, 200);
  },
);

test(
  'scheme drafts isolate assets, preserve provenance on save-as and roll back stale replacements',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    let changeScheme: (() => Promise<void>) | undefined;
    const { pool, a, b, init, call, objects } = await setup(t, async () => changeScheme?.());
    const { code, productSystemId } = await readyTemplate(pool);
    const browser = await init(a);
    const path = '/records/from-scheme/' + encodeURIComponent(code);
    const source = async () =>
      (
        await pool.query(
          `SELECT s.revision AS source_scheme_revision, t.revision AS source_template_revision, t.draft, t.layout
       FROM schemes s JOIN scheme_design_templates t ON t.scheme_id=s.id WHERE s.code=$1 ORDER BY t.revision DESC LIMIT 1`,
          [code],
        )
      ).rows[0];
    const { draft, layout, ...revisions } = await source();
    const create = { requestId: randomUUID() };
    assert.equal((await call('', '', path, create)).statusCode, 401);
    const response = await call(a, browser, path, create);
    assert.equal(response.statusCode, 200, response.body);
    const first = response.json().data;
    assert.equal(first.productSystemId, productSystemId);
    assert.equal(first.sourceType, 'template');
    assert.equal(first.sourceDesignId, null);
    assert.equal(first.layoutJob, null);
    assert.equal(first.conceptJobId, null);
    assert.deepEqual(first.referenceAssetIds, []);
    assert.equal(first.draft.backgroundJobId ?? null, null);
    assert.doesNotMatch(JSON.stringify(first.draft), /PRIVATE|design-asset:|https?:/);
    assert.deepEqual(first.draft.entities, draft.entities);
    assert.deepEqual(first.layout.walls, layout.walls);
    assert.ok(objects.size > 0);
    const uploads = objects.size;
    assert.deepEqual((await call(a, browser, path, create)).json().data, first);
    assert.equal((await call(a, browser, path, { requestId: randomUUID() })).json().error.reason, 'DESIGN_DRAFT_EXISTS');
    assert.equal(objects.size, uploads);
    const refs = await pool.query('SELECT asset_id FROM design_asset_refs WHERE design_id=$1', [first.designId]);
    assert.ok(refs.rowCount);
    assert.equal((await call(b, await init(b), '/' + first.designId)).statusCode, 404);

    const edit = await call(a, browser, '/' + first.designId, {
      revision: first.revision,
      draft: { ...first.draft, brief: { theme: 'Edited' } },
    });
    assert.equal(edit.statusCode, 200, edit.body);
    assert.deepEqual(await source(), { draft, layout, ...revisions });
    const replace = {
      requestId: randomUUID(),
      previous: { designId: first.designId, revision: edit.json().data.revision, action: 'save', name: 'Saved', target: 'new' },
    };
    const second = await call(a, browser, path, replace);
    assert.equal(second.statusCode, 200, second.body);
    const next = second.json().data;
    assert.notEqual(next.designId, first.designId);
    assert.deepEqual(next.draft, first.draft);
    assert.deepEqual((await call(a, browser, path, replace)).json().data, next);
    assert.equal(
      (
        await pool.query('SELECT asset_id FROM design_asset_refs WHERE design_id=$1 AND asset_id=$2', [
          next.designId,
          refs.rows[0].asset_id,
        ])
      ).rowCount,
      0,
    );

    changeScheme = async () => {
      await pool.query("UPDATE schemes SET publish_status='unpublished',revision=revision+1 WHERE code=$1", [code]);
    };
    const conflict = await call(a, browser, path, {
      requestId: randomUUID(),
      previous: { designId: next.designId, revision: next.revision, action: 'discard' },
    });
    assert.equal(conflict.json().error.reason, 'DESIGN_TEMPLATE_UNAVAILABLE', conflict.body);
    assert.deepEqual((await call(a, browser, '/current')).json().data, next);
    const other = await init(a);
    const copy = await call(a, other, '/records/' + first.designId + '/edit', { requestId: randomUUID() });
    assert.equal(copy.statusCode, 200, copy.body);
    const copyId = copy.json().data.designId;
    const saved = await call(a, other, '/' + copyId + '/save', { revision: copy.json().data.revision, name: 'Copy', target: 'new' });
    assert.equal(saved.statusCode, 200, saved.body);
    const provenance = await pool.query(
      'SELECT source_scheme_code,source_scheme_revision,source_template_revision FROM design_records WHERE id=ANY($1::uuid[])',
      [[first.designId, next.designId, copyId]],
    );
    assert.deepEqual(provenance.rows, Array(3).fill({ source_scheme_code: code, ...revisions }));
  },
);
test('browser drafts serialize creation, edits, claims and account switches', { skip: !process.env.PROJECT_TEST_DATABASE_URL }, async t => {
  const { a, b, pool, init, call } = await setup(t);
  const blank = () => ({ sourceType: 'blank', requestId: randomUUID() });
  assert.equal((await call(a, '', '', blank())).json().error.reason, 'DESIGN_BROWSER_REQUIRED');
  assert.equal((await call(a, '', '/current')).json().data, null);
  const first = await init(a),
    second = await init(a);
  assert.equal((await call(a, first, '', { ...blank(), sourceType: 'reference', referenceAssetIds: [randomUUID()] })).statusCode, 404);
  const ref = await init(a),
    concept = await init(a);
  const asset = randomUUID(),
    conceptId = randomUUID();
  await pool.query(
    `INSERT INTO design_concept_assets(id,user_id,object_key,filename,mime_type,byte_size,width_px,height_px)
    VALUES($1,$2,'draft-preview','image.png','image/png',100,30,30)`,
    [asset, a],
  );
  await pool.query(
    `INSERT INTO design_concept_jobs(id,user_id,request_key,input,status,selected_asset_id)
    VALUES($1,$2,'layout-test','{}','succeeded',$3)`,
    [conceptId, a, asset],
  );
  const generationInput = { width: 6, depth: 3, height: 2.5, storageCorner: '' };
  const start = { sourceType: 'reference', requestId: randomUUID(), referenceAssetIds: [asset], generationInput };
  assert.equal((await call(a, ref, '', { ...start, generationInput: { ...generationInput, width: -2 } })).statusCode, 400);
  assert.equal((await call(b, await init(b), '', start)).statusCode, 404);
  assert.equal((await pool.query('SELECT id FROM design_layout_jobs')).rowCount, 0);
  const [initial, replay] = await Promise.all([call(a, ref, '', start), call(a, ref, '', start)]);
  assert.equal(initial.statusCode, 200, initial.body);
  const pending = initial.json().data;
  assert.equal(
    pending.productSystemLabel,
    (await pool.query('SELECT item_label FROM dictionary_items WHERE id=$1', [pending.productSystemId])).rows[0].item_label,
  );
  assert.deepEqual(pending, replay.json().data);
  assert.equal(pending.layoutJob.status, 'pending');
  assert.equal(pending.layout, null);
  assert.deepEqual(pending.referenceUrls, ['https://storage.test/draft-preview']);
  assert.equal((await call(a, ref, '', { ...start, requestId: randomUUID() })).json().error.reason, 'DESIGN_DRAFT_EXISTS');
  assert.equal((await pool.query('SELECT job_id FROM design_layout_job_outbox')).rowCount, 1);
  const target = '/' + pending.designId;
  const jobs = target + '/layout-jobs';
  const action = jobs + '/' + pending.layoutJob.jobId;
  assert.equal((await call(a, second, action + '/events')).statusCode, 404);
  assert.equal((await call(a, ref, target, { revision: 1, name: 'busy' })).json().error.reason, 'DESIGN_DRAFT_GENERATING');
  const retry = { revision: 1, requestId: randomUUID(), referenceAssetIds: [asset], generationInput: { ...generationInput, width: 5 } };
  assert.equal((await call(a, ref, jobs, retry)).json().error.reason, 'DESIGN_DRAFT_GENERATING');
  assert.equal((await call(a, ref, action + '/cancel', { revision: 2 })).statusCode, 409);
  assert.equal((await call(a, ref, action + '/cancel', { revision: 1 })).json().data.layoutJob.status, 'cancelled');
  assert.equal((await pool.query('SELECT job_id FROM design_layout_job_outbox')).rowCount, 0);
  const resumed = (await call(a, ref, jobs, retry)).json().data;
  assert.notEqual(resumed.layoutJob.jobId, pending.layoutJob.jobId);
  assert.equal(resumed.designId, pending.designId);
  assert.equal(resumed.revision, 2);
  assert.equal(resumed.generationInput.width, 5);
  assert.deepEqual((await call(a, ref, jobs, retry)).json().data, resumed);
  assert.deepEqual((await call(a, ref, '/current')).json().data, resumed);
  assert.equal((await call(a, ref, action + '/cancel', { revision: 2 })).statusCode, 409);
  const chosen = { ...start, sourceType: 'concept', conceptJobId: conceptId, requestId: randomUUID() };
  assert.equal((await call(a, concept, '', { ...chosen, conceptJobId: randomUUID() })).statusCode, 404);
  const selected = (await call(a, concept, '', chosen)).json().data;
  assert.equal(selected.conceptJobId, conceptId);
  assert.equal(selected.layoutJob.status, 'pending');
  const inputs = [blank(), blank()];
  const created = await Promise.all(inputs.map(input => call(a, first, '', input)));
  assert.deepEqual(created.map(r => r.statusCode).sort(), [200, 409]);
  assert.equal(created.find(r => r.statusCode === 409)!.json().error.reason, 'DESIGN_DRAFT_EXISTS');
  const index = created.findIndex(r => r.statusCode === 200);
  const draft = created[index]!.json().data;
  assert.equal(draft.layout, null);
  await assert.rejects(
    pool.query(
      `INSERT INTO design_records(id,user_id,status,source_type,request_id,saved_at,browser_id,origin_browser_id)
       SELECT gen_random_uuid(),user_id,'draft','blank',gen_random_uuid(),NULL,browser_id,origin_browser_id
       FROM design_records WHERE id=$1`,
      [draft.designId],
    ),
    { code: '23505', constraint: 'uq_design_records_active_browser' },
  );
  assert.deepEqual((await call(a, first, '', inputs[index]!)).json().data, draft);
  const id = '/' + draft.designId;
  const other = (await call(a, second, '', blank())).json().data;
  assert.notEqual(other.designId, draft.designId);
  assert.equal((await call(a, second, id)).statusCode, 404);
  assert.equal((await call(a, second, id, { revision: 1, name: 'foreign' })).statusCode, 409);
  const edits = await Promise.all(['left', 'right'].map(name => call(a, first, id, { revision: 1, draft: { name } })));
  assert.equal(edits.find(r => r.statusCode === 409)!.json().error.reason, 'DESIGN_DRAFT_CONFLICT');
  const edited = edits.find(r => r.statusCode === 200)!.json().data;
  assert.equal(edited.revision, 2);
  assert.deepEqual((await call(a, first, id)).json().data, edited);
  assert.equal((await call(b, first, '/current')).statusCode, 409);
  const activate = { activate: true };
  assert.equal((await call(b, first, '/browser', activate)).statusCode, 200);
  assert.equal((await call(b, first, '/current')).json().data, null);
  assert.equal((await call(a, first, '/browser', {})).statusCode, 409);
  assert.equal((await call(a, first, id, { revision: 2, name: 'old' })).statusCode, 409);
  assert.equal((await call(b, first, '', blank())).statusCode, 200);
  assert.equal((await call(a, first, '/browser', activate)).statusCode, 200);
  const restored = (await call(a, first, '/current')).json().data;
  assert.equal(restored.designId, draft.designId);
  assert.ok(restored.revision > 2);
  assert.deepEqual(restored.draft, edited.draft);
  const guest = await init('');
  assert.equal((await call('', guest, '', { ...blank(), sourceType: 'template' })).statusCode, 401);
  const guestDraft = (await call('', guest, '', blank())).json().data;
  const guestRecords = await listDesigns(pool, { status: 'draft', designId: guestDraft.designId });
  assert.equal(guestRecords.total, 1);
  assert.equal(guestRecords.items[0]!.username, '游客');
  assert.equal((await call('', guest.split('; ')[0]!, '/current')).statusCode, 409);
  assert.equal((await call(a, guest, '/browser', activate)).statusCode, 200);
  assert.equal((await call(a, guest, '/current')).json().data.designId, guestDraft.designId);
  assert.equal((await call('', guest, '/current')).statusCode, 409);
  assert.equal((await call('', guest, '/browser', activate)).statusCode, 200);
  const anonymous = (await call('', guest, '', blank())).json().data;
  assert.equal((await call(a, guest, '/browser', activate)).json().error.reason, 'DESIGN_DRAFT_EXISTS');
  assert.equal((await call('', guest, '/current')).json().data.designId, anonymous.designId);
  await pool.query("UPDATE design_records SET status='discarded',browser_id=NULL,discarded_at=now() WHERE id=$1", [draft.designId]);
  assert.equal((await call(a, first, id, { revision: restored.revision, name: 'old' })).json().error.reason, 'DESIGN_DRAFT_NOT_EDITABLE');
  assert.equal((await call(a, first, '', inputs[index]!)).statusCode, 409);
  assert.equal((await call(a, first, '', blank())).statusCode, 200);

  // Replacing a running job cancels the outbox and guards against a late AI result.
  const next = {
    ...blank(),
    sourceType: 'template',
    layout: {
      width: 6000,
      depth: 3000,
      height: 2500,
      walls: [{ id: 'w1', name: '背墙', x: 0, y: 0, length: 1000, thickness: 62, angle: 0 }],
      doors: [],
      columns: [],
      fixtures: [],
    },
    draft: { entities: [] },
  };
  const life = await init(a);
  const running = (await call(a, life, '', { ...start, requestId: randomUUID() })).json().data;
  const replace = { designId: running.designId, revision: running.revision, action: 'discard', next };
  const save = { revision: 1, name: 'First', target: 'new' };
  assert.equal((await call(a, life, '/' + running.designId + '/save', save)).json().error.reason, 'DESIGN_DRAFT_GENERATING');
  await processLayoutJob(
    pool,
    running.layoutJob.jobId,
    async () => {
      const res = await call(a, life, '/replace', replace);
      assert.equal(res.statusCode, 200, res.body);
      return { late: true } as never;
    },
    async () => {},
  );
  const template = (await call(a, life, '/replace', replace)).json().data;
  assert.equal(template.sourceType, 'template');
  assert.deepEqual((await call(a, life, '', next)).json().data, template);
  assert.equal((await call(a, life, '/replace', { ...replace, designId: randomUUID() })).statusCode, 409);
  assert.deepEqual((await call(a, life, '/current')).json().data, template);
  assert.equal(
    (await pool.query('SELECT status FROM design_layout_jobs WHERE id=$1', [running.layoutJob.jobId])).rows[0].status,
    'cancelled',
  );
  assert.equal((await pool.query('SELECT draft FROM design_records WHERE id=$1', [running.designId])).rows[0].draft, null);
  const original = template.designId;
  const saving = {
    ...save,
    designId: original,
    action: 'save',
    next: { ...start, requestId: randomUUID(), referenceAssetIds: [randomUUID()] },
  };
  assert.equal((await call(a, life, '/replace', saving)).statusCode, 404);
  assert.deepEqual((await call(a, life, '/current')).json().data, template);
  assert.equal((await call(a, life, '/' + original + '/discard', { revision: 2 })).json().error.reason, 'DESIGN_DRAFT_CONFLICT');
  assert.equal((await call(a, life, '/' + original + '/save', save)).json().data.designId, original);
  assert.equal((await call(a, life, '/current')).json().data, null);
  assert.equal((await call(a, life, '/' + original, { revision: 1, name: 'stale' })).json().error.reason, 'DESIGN_DRAFT_NOT_EDITABLE');
  const path = '/records/' + original + '/edit';
  const edit = () => ({ requestId: randomUUID() });
  assert.equal((await call(b, await init(b), path, edit())).statusCode, 404);
  const left = (await call(a, life, path, edit())).json().data;
  assert.equal(left.sourceDesignId, original);
  assert.deepEqual(left.layout, next.layout);
  assert.equal((await call(a, life, path, edit())).json().error.reason, 'DESIGN_DRAFT_EXISTS');
  assert.equal((await call(a, life, '/' + left.designId + '/discard', { revision: 1 })).statusCode, 200);
  assert.equal((await loadDesign(pool, a, original)).name, 'First');
  const side = await init(a);
  const right = (await call(a, side, path, edit())).json().data;
  const copy = (await call(a, life, path, edit())).json().data;
  const modified = await call(a, life, '/' + copy.designId, { revision: 1, draft: { entities: [], brand: 'ABC' } });
  assert.equal(modified.statusCode, 200);
  assert.deepEqual((await loadDesign(pool, a, original)).draft, next.draft);
  const update = { target: 'update', revision: 2, name: 'Updated' };
  const updated = await call(a, life, '/' + copy.designId + '/save', update);
  assert.equal(updated.statusCode, 200, updated.body);
  assert.equal(updated.json().data.designId, original);
  assert.equal((await loadDesign(pool, a, original)).draft.brand, 'ABC');
  await assert.rejects(saveDesignBom(pool, a, original, 'First', next.layout, 2), { reason: 'DESIGN_RECORD_CONFLICT' });
  const conflict = await call(a, side, '/' + right.designId + '/save', { ...update, revision: 1 });
  assert.equal(conflict.json().error.reason, 'DESIGN_RECORD_CONFLICT');
  assert.deepEqual((await call(a, side, '/current')).json().data, right);
  const again = {
    ...save,
    designId: right.designId,
    action: 'save',
    next: { sourceType: 'history', sourceDesignId: original, requestId: randomUUID() },
  };
  const fresh = await call(a, side, '/replace', again);
  assert.equal(fresh.statusCode, 200, fresh.body);
  assert.equal(fresh.json().data.name, 'Updated');
  assert.equal((await listDesigns(pool, {}, a)).total, 2);
  assert.equal((await loadDesign(pool, a, right.designId)).name, 'First');
  const archive = '/records/' + original + '/archive';
  const expectedRevision = updated.json().data.revision;
  assert.equal((await call(b, '', archive, { expectedRevision })).statusCode, 404);
  assert.equal((await call(a, life, archive, { expectedRevision: 1 })).statusCode, 409);
  assert.equal((await call(a, side, '/records/' + fresh.json().data.designId + '/archive', { expectedRevision: 1 })).statusCode, 404);
  for (let attempt = 0; attempt < 2; attempt++) {
    const archived = await call(a, life, archive, { expectedRevision });
    assert.deepEqual(archived.json().data, { archived: true }, archived.body);
  }
  assert.equal((await listDesigns(pool, {}, a)).total, 1);
  assert.equal((await listDesigns(pool, { status: 'saved' })).total, 1);
  const hidden = await listDesigns(pool, { status: 'archived' });
  assert.equal(hidden.items[0]?.designId, original);
  assert.equal(hidden.items[0]?.status, 'archived');
  await assert.rejects(loadDesign(pool, a, original), { reason: 'RESOURCE_NOT_FOUND' });
  assert.equal((await call(a, life, path, edit())).statusCode, 404);
  const staleCopy = '/' + fresh.json().data.designId + '/save';
  assert.equal((await call(a, side, staleCopy, { ...update, revision: 1 })).json().error.reason, 'DESIGN_RECORD_CONFLICT');
  assert.equal((await call(a, side, staleCopy, save)).statusCode, 200);
  const empty = (await call(a, life, '', blank())).json().data;
  assert.equal((await call(a, life, '/' + empty.designId + '/save', save)).json().error.reason, 'DESIGN_DRAFT_LAYOUT_REQUIRED');
  await processLayoutJob(
    pool,
    selected.layoutJob.jobId,
    async () => ({ width: 6 }) as never,
    async () => {},
  );
  assert.equal((await call(a, concept, '/' + selected.designId + '/save', { ...save, revision: 2 })).statusCode, 200);
  const history = () => listDesigns(pool, { designId: selected.designId }, a);
  assert.equal((await history()).items[0]?.quoteState, 'review_layout');
  const generated = (await call(a, concept, '/records/' + selected.designId + '/edit', edit())).json().data;
  assert.deepEqual(generated.generationInput, generationInput);
  assert.deepEqual(generated.draft.plan, { width: 6 });
  const reviewed = { ...next.layout, walls: [{ ...next.layout.walls[0], length: 992 }] };
  const synced = await call(a, concept, '/' + generated.designId, { revision: 1, draft: next.draft, layout: reviewed });
  assert.equal(synced.statusCode, 200, synced.body);
  const count = (await listDesigns(pool, {}, a)).total;
  const revised = await call(a, concept, '/' + generated.designId + '/save', { ...update, name: 'First' });
  assert.equal(revised.statusCode, 200, revised.body);
  assert.equal(revised.json().data.designId, selected.designId);
  assert.equal((await listDesigns(pool, {}, a)).total, count);
  assert.equal((await history()).items[0]?.quoteState, 'recalculate');
  await saveDesignBom(pool, a, selected.designId, 'First', reviewed, revised.json().data.revision);
  assert.equal((await history()).items[0]?.quoteState, 'ready');
});
test(
  'design image references follow browser claims, revisions and saved copies',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const { a, b, pool, init, call, app, objects } = await setup(t);
    const browser = await init('');
    const layout = {
      width: 6000,
      depth: 3000,
      height: 2500,
      walls: [{ id: 'w1', name: 'wall', x: 0, y: 0, length: 1000, thickness: 62, angle: 0 }],
      doors: [],
      columns: [],
      fixtures: [],
    };
    const created = await call('', browser, '', { sourceType: 'blank', requestId: randomUUID(), layout });
    const id = created.json().data.designId;
    const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'blue' } })
      .png()
      .toBuffer();
    const image = 'data:image/png;base64,' + bytes.toString('base64');
    const upload = { image, revision: 1, checksum: createHash('sha256').update(bytes).digest('hex') };
    const path = '/' + id;
    const send = (payload: object) => call('', browser, path + '/assets', payload);
    assert.equal((await send({ ...upload, checksum: '0'.repeat(64) })).statusCode, 400);
    assert.equal((await send({ ...upload, image: image.replace('png', 'jpeg') })).statusCode, 400);
    assert.equal(objects.size, 0);
    const response = await send(upload);
    assert.equal(response.statusCode, 200, response.body);
    const { assetId } = response.json().data;
    const link = (actor: string, designId = id, action = 'preview') =>
      app.inject({
        url: '/design/' + designId + '/assets/' + assetId + '/' + action,
        headers: { actor, cookie: browser, 'x-design-browser': '1' },
      });
    assert.equal((await link('')).statusCode, 200);
    const marker = 'design-asset:' + assetId;
    const patched = await call('', browser, path, { revision: 1, draft: { artwork: { logo: marker }, faces: { w1: { image } } } });
    assert.equal(patched.statusCode, 200, patched.body);
    assert.equal(patched.json().data.draft.artwork.logo, image);
    assert.equal(objects.size, 1);
    assert.equal((await pool.query('SELECT draft FROM design_records WHERE id=$1', [id])).rows[0].draft.faces.w1.image, marker);
    assert.equal((await send(upload)).statusCode, 409);
    const activate = { activate: true };
    await call(a, browser, '/browser', activate);
    assert.equal((await link(a, id, 'download')).statusCode, 200);
    await call('', browser, '/browser', activate);
    assert.notEqual((await link('')).statusCode, 200);
    await call(b, browser, '/browser', activate);
    assert.notEqual((await link(b)).statusCode, 200);
    const other = (await call(b, browser, '', { sourceType: 'blank', requestId: randomUUID() })).json().data;
    assert.equal((await call(b, browser, '/' + other.designId, { revision: 1, draft: { image: marker } })).statusCode, 404);
    await call(a, browser, '/browser', activate);
    const saved = await call(a, browser, path + '/save', { revision: 5, target: 'new', name: 'Images' });
    assert.equal(saved.statusCode, 200, saved.body);
    const edit = async () => (await call(a, browser, '/records/' + id + '/edit', { requestId: randomUUID() })).json().data;
    const copy = await edit();
    assert.equal(copy.draft.faces.w1.image, image);
    assert.equal((await call(a, browser, '/' + copy.designId + '/discard', { revision: 1 })).statusCode, 200);
    assert.notEqual((await link(a, copy.designId)).statusCode, 200);
    assert.equal((await link(a)).statusCode, 200);
    const separate = await edit();
    const another = await call(a, browser, '/' + separate.designId + '/save', { revision: 1, target: 'new', name: 'Copy' });
    assert.equal(another.statusCode, 200, another.body);
    const second = await edit();
    const replacement = await sharp(bytes).webp().toBuffer();
    const logo = 'data:image/webp;base64,' + replacement.toString('base64');
    const changed = await call(a, browser, '/' + second.designId, { revision: 1, draft: { artwork: { logo } } });
    assert.equal(changed.statusCode, 200);
    assert.equal((await link(a, second.designId)).statusCode, 404);
    const updated = await call(a, browser, '/' + second.designId + '/save', { revision: 2, target: 'update', name: 'New' });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal((await call(a, browser, '/records/' + id)).json().data.draft.artwork.logo, logo);
    assert.equal((await call(a, browser, '/records/' + separate.designId)).json().data.draft.artwork.logo, image);
    assert.equal((await link(a, separate.designId)).statusCode, 200);
    assert.equal((await link(a)).statusCode, 200);
    assert.equal(
      (await call(a, browser, '/records/' + id + '/archive', { expectedRevision: updated.json().data.revision })).statusCode,
      200,
    );
    assert.equal((await link(a)).statusCode, 200);
    assert.notEqual((await link(b)).statusCode, 200);
  },
);
