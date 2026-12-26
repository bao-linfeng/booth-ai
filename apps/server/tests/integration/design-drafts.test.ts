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
  await registerDraftRoutes(app, pool, { eval: async () => 1 } as unknown as Redis, true);
  function call(actor: string, cookie: string, suffix: string, payload?: object) {
    return app.inject({
      method: payload ? (suffix.startsWith('/') && suffix !== '/browser' ? 'PATCH' : 'POST') : 'GET',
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
