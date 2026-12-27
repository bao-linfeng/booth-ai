import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { backfillDesignAssets } from '../../src/modules/design/records/asset-backfill.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

test(
  'asset backfill retries per design, preserves concurrent edits and verifies backups before cleanup',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const owner = randomUUID(),
      saved = randomUUID(),
      draft = randomUUID();
    await pool.query("INSERT INTO users(id,external_user_id,username) VALUES($1,1,'owner')", [owner]);
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } })
      .png()
      .toBuffer();
    const original = { artwork: { logo: 'data:image/png;base64,' + png.toString('base64') }, title: 'untouched' };
    await pool.query(
      `INSERT INTO design_records(id,user_id,status,draft,saved_at,source_type,request_id)
    VALUES ($1,$3,'saved',$4,now(),NULL,NULL), ($2,$3,'draft',$4,NULL,'blank',gen_random_uuid()),
    (gen_random_uuid(),$3,'saved','{"title":"plain"}',now(),NULL,NULL)`,
      [saved, draft, owner, original],
    );
    const objects = new Map<string, Buffer>();
    let interrupted = true,
      corrupt = false;
    const storage = {
      async putBuffer(key: string, body: Uint8Array) {
        if (interrupted) {
          interrupted = false;
          throw new Error('offline');
        }
        objects.set(key, Buffer.from(body));
      },
      async getBuffer(key: string) {
        return corrupt ? Buffer.from('bad') : objects.get(key)!;
      },
      async delete(key: string) {
        objects.delete(key);
      },
    };
    const countBackups = async () => (await pool.query('SELECT design_id FROM design_asset_backfills')).rowCount;
    const read = async (id: string) => (await pool.query('SELECT draft,revision FROM design_records WHERE id=$1', [id])).rows[0];
    assert.deepEqual(await backfillDesignAssets(pool, storage, 'preview'), { candidates: 2, completed: 0, failed: [] });
    assert.equal(interrupted, true);
    assert.equal(await countBackups(), 0);
    const first = await backfillDesignAssets(pool, storage, 'apply');
    assert.equal(first.completed, 1);
    assert.equal(first.failed.length, 1);
    const failed = first.failed[0]!;
    assert.deepEqual(await read(failed), { draft: original, revision: 1 });
    assert.equal(await countBackups(), 1);
    const edited = { ...original, title: 'concurrent edit' };
    const race = await backfillDesignAssets(
      pool,
      {
        ...storage,
        async putBuffer(key, body) {
          await pool.query('UPDATE design_records SET revision=revision+1,draft=$2 WHERE id=$1', [failed, edited]);
          await storage.putBuffer(key, body);
        },
      },
      'apply',
    );
    assert.deepEqual(race.failed, [failed]);
    assert.deepEqual(await read(failed), { draft: edited, revision: 2 });
    assert.equal((await pool.query('SELECT asset_id FROM design_asset_refs WHERE design_id=$1', [failed])).rowCount, 0);
    assert.deepEqual(await backfillDesignAssets(pool, storage, 'apply'), { candidates: 1, completed: 1, failed: [] });
    assert.equal(await countBackups(), 2);
    const migrated = await read(failed);
    assert.match(migrated.draft.artwork.logo, /^design-asset:/);
    assert.equal(migrated.draft.title, edited.title);
    assert.equal(migrated.revision, 2);
    assert.deepEqual(await backfillDesignAssets(pool, storage, 'apply'), { candidates: 0, completed: 0, failed: [] });
    corrupt = true;
    assert.equal((await backfillDesignAssets(pool, storage, 'cleanup')).failed.length, 2);
    assert.equal(await countBackups(), 2);
    corrupt = false;
    assert.deepEqual(await backfillDesignAssets(pool, storage, 'cleanup'), { candidates: 2, completed: 2, failed: [] });
    assert.equal(await countBackups(), 0);
    assert.deepEqual(await read(failed), migrated);
    // Failed uploads and stale edits both leave pending objects. A linked object
    // remains protected regardless of age.
    assert.equal((await backfillDesignAssets(pool, storage, 'prune')).candidates, 0);
    await pool.query("UPDATE design_assets SET created_at=now()-interval '25 hours'");
    const offline = await backfillDesignAssets(
      pool,
      {
        ...storage,
        async delete() {
          throw new Error('offline');
        },
      },
      'prune',
    );
    assert.equal(offline.failed.length, 2);
    assert.equal((await pool.query('SELECT id FROM design_assets')).rowCount, 2);
    assert.deepEqual(await backfillDesignAssets(pool, storage, 'prune'), { candidates: 2, completed: 2, failed: [] });
    assert.equal(objects.size, 2);
    assert.equal((await backfillDesignAssets(pool, storage, 'prune')).candidates, 0);
  },
);
