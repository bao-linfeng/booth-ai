import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import { listDesigns, loadDesign } from '../../src/modules/design/records/designs.js';
import { getLatestDesignRendering } from '../../src/modules/design/renderings/renderings.js';
import { migrateTestSchema } from '../helpers/migrate-test-schema.js';

test(
  'single draft migration preserves saved designs and task-only records without exposing placeholders',
  {
    skip: !process.env.PROJECT_TEST_DATABASE_URL,
  },
  async t => {
    const connectionString = process.env.PROJECT_TEST_DATABASE_URL;
    const schema = 'draft_migration_' + randomUUID().replaceAll('-', '');
    const admin = new pg.Pool({ connectionString });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({ connectionString, options: `-c search_path=${schema}` });
    t.after(async () => {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    });
    await migrateTestSchema(pool, { before: 144 });
    const user = randomUUID(),
      design = randomUUID(),
      placeholder = randomUUID();
    const layout = { width: 6, depth: 3 },
      draft = { entities: [] };
    await pool.query("INSERT INTO users(id,external_user_id,username) VALUES ($1,1,'migration-user')", [user]);
    await pool.query(
      `INSERT INTO design_records(id,user_id,name,layout,draft,updated_at)
     VALUES ($1,$2,'Original',$3,$4,'2025-01-01'),($5,$2,NULL,NULL,NULL,'2025-02-01')`,
      [design, user, layout, draft, placeholder],
    );
    for (const id of [design, placeholder]) {
      await pool.query(
        `INSERT INTO design_bom_versions(design_id,revision,name,layout,bom,content_hash)
      VALUES ($1,1,'Original',$2,'{}','first')`,
        [id, layout],
      );
      await pool.query(
        `INSERT INTO design_model_jobs(design_id,user_id,layout,content_hash,source_hash)
      VALUES ($1,$2,$3,'a','b')`,
        [id, user, layout],
      );
      await pool.query(
        `INSERT INTO design_renderings(design_id,revision,images)
      VALUES ($1,1,'{"front":"a","left":"b","right":"c"}')`,
        [id],
      );
    }
    const sql = await readFile(new URL('../../src/scripts/design-legacy-inventory.sql', import.meta.url), 'utf8');
    const inventory = (await pool.query(sql)).rows;
    assert.deepEqual(
      inventory,
      ['complete', 'placeholder'].map(kind => ({ kind, designs: 1, bom_versions: 1, model_jobs: 1, renderings: 1 })),
    );
    const links = async () =>
      (
        await pool.query(`
    SELECT d.id,b.id AS bom,m.id AS model,r.id AS rendering FROM design_records d
    JOIN design_bom_versions b ON b.design_id=d.id
    JOIN design_model_jobs m ON m.design_id=d.id
    JOIN design_renderings r ON r.design_id=d.id ORDER BY d.id`)
      ).rows;
    const before = await links();
    await migrateTestSchema(pool, { from: 144 });
    assert.deepEqual(await links(), before);
    assert.deepEqual((await pool.query(sql)).rows, inventory);
    assert.equal(
      (await pool.query("SELECT id FROM design_records WHERE status='saved' AND saved_at=updated_at AND browser_id IS NULL")).rowCount,
      2,
    );
    const storage = { signDownload: async (key: string) => 'signed/' + key };
    const latest = () => getLatestDesignRendering(pool, storage, user, design);
    const historical = await latest();
    assert.equal(historical?.id, before.find(row => row.id === design).rendering);
    assert.deepEqual(historical?.images, { front: 'signed/a', left: 'signed/b', right: 'signed/c' });
    await pool.query('UPDATE design_records SET revision=2 WHERE id=$1', [design]);
    assert.equal(await latest(), null);
    await pool.query('UPDATE design_render_versions SET design_id=$1,revision=2,design_revision=2 WHERE design_id=$2', [
      design,
      placeholder,
    ]);
    await pool.query(
      "INSERT INTO design_render_versions(design_id,revision,design_revision,front_key,left_key,right_key) VALUES($1,3,2,'d','e','f')",
      [design],
    );
    assert.equal((await latest())?.revision, 3);
    assert.deepEqual(await links(), before);
    await pool.query(await readFile(new URL('../../src/scripts/rollback-design-renderings.sql', import.meta.url), 'utf8'));
    const restored = await pool.query(
      'SELECT id,revision,design_revision,images FROM design_renderings WHERE design_id=$1 ORDER BY revision',
      [design],
    );
    assert.deepEqual(
      restored.rows.map(row => row.design_revision),
      [null, 2, 2],
    );
    assert.equal(restored.rows[1].id, before.find(row => row.id === placeholder).rendering);
    assert.deepEqual(restored.rows[2].images, { front: 'd', left: 'e', right: 'f' });
    const saved = await listDesigns(pool, {}, user);
    assert.equal(saved.total, 1);
    assert.equal(saved.items[0]?.designId, design);
    const original = await loadDesign(pool, user, design);
    assert.deepEqual(original.layout, layout);
    assert.deepEqual(original.draft, draft);
    await assert.rejects(loadDesign(pool, user, placeholder), { reason: 'RESOURCE_NOT_FOUND' });
  },
);
