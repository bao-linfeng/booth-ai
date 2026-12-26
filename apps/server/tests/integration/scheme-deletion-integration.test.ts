import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { deleteScheme, getSchemeDeletionImpact } from '../../src/modules/schemes/service.js';

test(
  'scheme deletion rechecks references after locking and rolls back on audit failure',
  { skip: !process.env.BOM_TEST_DATABASE_URL },
  async t => {
    const pool = new pg.Pool({ connectionString: process.env.BOM_TEST_DATABASE_URL });
    const code = `delete-${randomUUID()}`;
    const child = `${code}-child`;
    const adminId = randomUUID();
    t.after(async () => {
      await pool.query('DELETE FROM schemes WHERE code = ANY($1::text[])', [[code, child]]);
      await pool.query('DELETE FROM admin_audit_logs WHERE admin_id = $1', [adminId]);
      await pool.query('DELETE FROM admins WHERE id = $1', [adminId]);
      await pool.end();
    });
    await pool.query(
      "INSERT INTO admins (id,external_user_id,username,roles,permissions) VALUES ($1,$2,$3,ARRAY['ROLE_ADMIN'],ARRAY['schemes.delete'])",
      [adminId, Math.floor(Math.random() * 1e12), code],
    );
    await pool.query('INSERT INTO schemes (code, name) VALUES ($1, $1)', [code]);
    assert.equal((await getSchemeDeletionImpact(pool, code)).canDelete, true);

    const blocked = { statusCode: 409, reason: 'SCHEME_DELETE_BLOCKED' };
    async function concurrentChange(sql: string, params: string[]) {
      const writer = await pool.connect();
      try {
        await writer.query('BEGIN');
        await writer.query(sql, params);
        const deletion = assert.rejects(deleteScheme(pool, adminId, code), blocked);
        // Verify the DELETE transaction is actually waiting on this writer before releasing it.
        const deadline = Date.now() + 5000;
        let waiting = false;
        while (!waiting && Date.now() < deadline) {
          const result = await writer.query('SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))');
          waiting = !!result.rowCount;
          if (!waiting) await delay(50);
        }
        await writer.query('COMMIT');
        await deletion;
        assert.ok(waiting);
      } finally {
        await writer.query('ROLLBACK');
        writer.release();
      }
    }
    await concurrentChange("UPDATE schemes SET publish_status = 'published' WHERE code = $1", [code]);
    assert.equal((await getSchemeDeletionImpact(pool, code)).published, true);
    await pool.query("UPDATE schemes SET publish_status = 'draft' WHERE code = $1", [code]);
    await concurrentChange('INSERT INTO schemes (code, name, parent_code) VALUES ($1, $1, $2)', [child, code]);
    assert.equal((await getSchemeDeletionImpact(pool, code)).children, 1);
    await pool.query('DELETE FROM schemes WHERE code = $1', [child]);

    await assert.rejects(deleteScheme(pool, randomUUID(), code), { code: '23503' });
    assert.equal((await getSchemeDeletionImpact(pool, code)).canDelete, true);
    await deleteScheme(pool, adminId, code);
    await assert.rejects(getSchemeDeletionImpact(pool, code), { statusCode: 404 });
    assert.equal((await pool.query("SELECT id FROM admin_audit_logs WHERE target_id=$1 AND action='scheme.delete'", [code])).rowCount, 1);
  },
);
