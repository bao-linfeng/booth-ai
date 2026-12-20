import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { loadDesign } from '../../src/modules/design/records/designs.js';
import { migrateTestSchema } from '../helpers/migrate-test-schema.js';

test(
  'business renames reconcile legacy template ids, preserve model files and migrate project sources',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const connectionString = process.env.PROJECT_TEST_DATABASE_URL;
    const schema = 'renames_' + randomUUID().replaceAll('-', '');
    const admin = new pg.Pool({ connectionString });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({ connectionString, options: `-c search_path=${schema}` });
    t.after(async () => {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    });
    await migrateTestSchema(pool, { before: 124 });
    await pool.query("CREATE TABLE canvas_artwork_templates AS SELECT * FROM canvas_templates WHERE key='coast'");
    const oldId = randomUUID();
    await pool.query('UPDATE canvas_artwork_templates SET id=$1, enabled=false', [oldId]);
    await assert.rejects(migrateTestSchema(pool, { from: 124, before: 125 }), /conflicting canvas template keys/);
    await pool.query('UPDATE canvas_artwork_templates SET enabled=true');
    const userId = randomUUID(),
      designId = randomUUID();
    await pool.query("INSERT INTO users(id,external_user_id,username) VALUES ($1,1,'migration-user')", [userId]);
    await pool.query('INSERT INTO fs62_bom_designs(id,user_id,draft) VALUES ($1,$2,$3)', [
      designId,
      userId,
      { artwork: { templateId: oldId, faces: { front: 'coast' } } },
    ]);
    await pool.query(
      `INSERT INTO fs62_model_jobs(user_id,design_id,status,layout,structure_only,model_key,content_hash,source_hash)
 VALUES ($1,$2,'succeeded','{}',true,'old/structure.glb','a','b'), ($1,$2,'pending','{}',false,null,'c','d')`,
      [userId, designId],
    );
    await pool.query("INSERT INTO projects(request_no,source_type,request_snapshot) VALUES ('MR-OLD','manual_request','{}')");
    await migrateTestSchema(pool, { from: 124, before: 133 });
    const system = (
      await pool.query("UPDATE dictionary_items SET item_value='FS62布框' WHERE item_value='fs62_fabric' RETURNING id,item_label")
    ).rows[0];
    const promptId = randomUUID();
    await pool.query("INSERT INTO prompt_templates(id,purpose,body,variables,enabled) VALUES ($1,'filter','legacy','{}',false)", [
      promptId,
    ]);
    await migrateTestSchema(pool, { from: 133 });
    assert.deepEqual((await pool.query('SELECT purpose,body FROM prompt_templates WHERE id=$1', [promptId])).rows, [
      { purpose: 'match_parse', body: 'legacy' },
    ]);
    await assert.rejects(pool.query("UPDATE prompt_templates SET purpose='filter' WHERE id=$1", [promptId]), { code: '23514' });
    await assert.rejects(pool.query('UPDATE prompt_templates SET industry_id=$1 WHERE id=$2', [randomUUID(), promptId]), {
      constraint: 'prompt_templates_match_parse_scope_check',
    });
    const record = await loadDesign(pool, userId, designId);
    assert.equal(record.productSystemId, system.id);
    assert.equal(record.productSystemLabel, system.item_label);
    const created = await pool.query('INSERT INTO design_records(id,user_id) VALUES ($1,$2) RETURNING product_system_id', [
      randomUUID(),
      userId,
    ]);
    assert.equal(created.rows[0].product_system_id, system.id);
    const template = (await pool.query("SELECT id FROM design_canvas_templates WHERE key='coast'")).rows[0];
    assert.deepEqual((await pool.query('SELECT draft,background_job_id FROM design_records WHERE id=$1', [designId])).rows, [
      { draft: { artwork: { templateId: template.id, faces: { front: 'coast' } } }, background_job_id: null },
    ]);
    assert.deepEqual((await pool.query('SELECT model_type,model_object_key FROM design_model_jobs ORDER BY model_type')).rows, [
      { model_type: 'full', model_object_key: null },
      { model_type: 'structure', model_object_key: 'old/structure.glb' },
    ]);
    await assert.rejects(
      pool.query("UPDATE design_model_jobs SET model_type='full' WHERE status='succeeded'"),
      /design_model_jobs_result_check/,
    );
    assert.equal((await pool.query("SELECT source_type FROM projects WHERE request_no='MR-OLD'")).rows[0].source_type, 'custom_request');
  },
);
