import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Redis } from 'ioredis';
import { registerDraftRoutes } from '../../src/http/client/design/drafts/index.js';
import type { Principal } from '../../src/modules/identity/principal.js';
import { contractApp } from '../helpers/http-app.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

test('browser drafts serialize creation, edits, claims and account switches', { skip: !process.env.PROJECT_TEST_DATABASE_URL }, async t => {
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
  await registerDraftRoutes(app, pool, { eval: async () => 1, publish: async () => 0 } as unknown as Redis, true, {
    signDownload: async key => `https://storage.test/${key}`,
  });
  function call(actor: string, cookie: string, suffix: string, payload?: object) {
    return app.inject({
      method: payload ? (/^\/[0-9a-f-]{36}$/.test(suffix) ? 'PATCH' : 'POST') : 'GET',
      url: '/design/drafts' + suffix,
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
});
