import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { createScheme, copyDraft, setArchived, updateScheme, listSchemes } from '../../src/modules/schemes/service.js';

test('archive retains history and copy creates an independent draft', { skip: !process.env.BOM_TEST_DATABASE_URL }, async t => {
  const pool = new pg.Pool({ connectionString: process.env.BOM_TEST_DATABASE_URL });
  const admin = randomUUID();
  const code = 'archive-' + admin;

  const target = code + '-copy';
  t.after(async () => {
    await pool.query('DELETE FROM schemes WHERE code=ANY($1::text[])', [[code, target]]);
    await pool.query('DELETE FROM admin_audit_logs WHERE admin_id=$1', [admin]);
    await pool.query('DELETE FROM admins WHERE id=$1', [admin]);
    await pool.end();
  });
  await pool.query("INSERT INTO admins(id,external_user_id,username,roles) VALUES($1,$2,$3,ARRAY['ROLE_ADMIN'])", [
    admin,
    Math.floor(Math.random() * 1e12),
    code,
  ]);
  const source = await createScheme(pool, admin, { code, name: code, keywords: ['展会'] });
  const rev = source.editRevision;
  await pool.query("UPDATE schemes SET publish_status='published',verification_status='verified' WHERE code=$1", [code]);
  await assert.rejects(setArchived(pool, admin, code, true, rev), { statusCode: 409 });
  const copy = await copyDraft(pool, admin, code, target, rev);
  assert.equal(copy.publishStatus, 'draft');
  assert.equal(copy.verificationStatus, 'unverified');
  assert.deepEqual(copy.keywords, source.keywords);
  await pool.query("UPDATE schemes SET publish_status='unpublished' WHERE code=$1", [code]);
  const archived = await setArchived(pool, admin, code, true, rev);
  assert.equal(archived.archived, true);
  const search = { page: 1, pageSize: 10, code };
  assert.equal((await listSchemes(pool, search)).total, 1);
  assert.equal((await listSchemes(pool, { ...search, archived: true })).data[0]?.code, code);
  await assert.rejects(updateScheme(pool, code, admin, { name: 'changed' }, archived.editRevision), { statusCode: 409 });
  await assert.rejects(setArchived(pool, admin, code, false, rev), { statusCode: 409 });
  const restored = await setArchived(pool, admin, code, false, archived.editRevision);
  assert.equal(restored.archived, false);
  assert.equal(restored.verificationStatus, 'unverified');
  assert.equal(restored.publishStatus, 'unpublished');
});
