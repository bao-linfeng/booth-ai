import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { commitBulk, previewBulk, listBulkFailures } from '../../src/modules/schemes/bulk.js';
import { copyDraft, createScheme, getScheme, updateScheme } from '../../src/modules/schemes/service.js';

test(
  'bulk changes isolate failures, require fresh permission and replay the original receipt',
  { skip: !process.env.BOM_TEST_DATABASE_URL },
  async t => {
    const pool = new pg.Pool({ connectionString: process.env.BOM_TEST_DATABASE_URL });
    const admin = randomUUID();
    const code = 'bulk-' + admin;
    const stale = code + '-stale';
    const copy = code + '-copy';
    const codes = [code, stale, code + '-missing', copy];
    t.after(async () => {
      await pool.query('DELETE FROM scheme_bulk_batches WHERE admin_id=$1', [admin]);
      await pool.query('DELETE FROM schemes WHERE code=ANY($1::text[])', [codes]);
      await pool.query('DELETE FROM admin_audit_logs WHERE admin_id=$1', [admin]);
      await pool.query('DELETE FROM admins WHERE id=$1', [admin]);
      await pool.end();
    });
    await pool.query("INSERT INTO admins(id,external_user_id,username,roles) VALUES($1,$2,$3,ARRAY['ROLE_ADMIN'])", [
      admin,
      Math.floor(Math.random() * 1e12),
      code,
    ]);
    const allow = () => undefined;
    await createScheme(pool, admin, { code, name: code, keywords: ['a'] });
    const second = await createScheme(pool, admin, { code: stale, name: stale, keywords: null });
    assert.equal((await copyDraft(pool, admin, stale, copy, second.editRevision)).keywords, null);
    const preview = await previewBulk(pool, admin, { codes, action: 'tags', mode: 'append', field: 'keywords', values: ['a', 'b'] }, allow);
    assert.deepEqual(preview.rows[0]?.after, ['a', 'b']);
    assert.deepEqual(preview.rows[2]?.errors, ['方案不存在']);
    await updateScheme(pool, stale, admin, { keywords: ['other'] }, second.editRevision);
    await assert.rejects(
      commitBulk(pool, admin, preview.batchId, 'denied', () => {
        throw Error('denied');
      }),
      /denied/,
    );
    await assert.rejects(commitBulk(pool, randomUUID(), preview.batchId, 'wrong owner', allow), /Batch not found/);
    const [first, replay] = await Promise.all([1, 2].map(() => commitBulk(pool, admin, preview.batchId, 'maintenance', allow)));
    assert.ok(first);
    assert.deepEqual(first, replay);
    assert.deepEqual(
      first.rows.map(row => row.errors.length),
      [0, 1, 1, 0],
    );
    assert.equal((await listBulkFailures(pool, admin)).items.length, 2);
    assert.deepEqual((await getScheme(pool, code)).keywords, ['a', 'b']);
    assert.deepEqual((await getScheme(pool, stale)).keywords, ['other']);
    assert.deepEqual((await getScheme(pool, copy)).keywords, ['a', 'b']);
    assert.equal((await pool.query("SELECT 1 FROM admin_audit_logs WHERE admin_id=$1 AND action='scheme.bulk.tags'", [admin])).rowCount, 2);
    for (const mode of ['remove', 'replace'] as const) {
      const result = await previewBulk(pool, admin, { codes: [code], action: 'tags', field: 'keywords', mode, values: ['b'] }, allow);
      assert.deepEqual(result.rows[0]?.after, mode === 'remove' ? ['a'] : ['b']);
    }
    const publish = await previewBulk(pool, admin, { codes: [code], action: 'publish' }, allow);
    assert.ok(publish.rows[0]?.errors.includes('缺少当前修订的整体审核通过记录'));
    await commitBulk(pool, admin, publish.batchId, 'cannot bypass', allow);
    assert.equal((await getScheme(pool, code)).publishStatus, 'draft');
  },
);
