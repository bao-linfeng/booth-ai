import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { transaction } from '../../src/infra/database.js';
import { digest } from '../../src/lib/digest.js';
import { confirmDesignBom } from '../../src/modules/design/bom/bom-versions.js';
import { readDesignQuote, recalculateDesignQuote } from '../../src/modules/design/records/quote.js';
import { listDesigns } from '../../src/modules/design/records/designs.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

test(
  'design quote checks saved owner, geometry, textures, rule, review and inline images',
  {
    skip: !process.env.PROJECT_TEST_DATABASE_URL,
  },
  async t => {
    const pool = await projectTestPool(t);
    const owner = randomUUID(),
      other = randomUUID(),
      designId = randomUUID(),
      operator = randomUUID();
    await pool.query("INSERT INTO users(id,external_user_id,username) VALUES ($1,1,'owner'),($2,2,'other')", [owner, other]);
    await pool.query("INSERT INTO admins(id,external_user_id,username) VALUES ($1,1,'reviewer')", [operator]);
    const wall = { id: 'rear', name: 'Rear', x: 0, y: 0, length: 992, thickness: 62, angle: 0 };
    const layout = { width: 3000, depth: 3000, height: 2495, walls: [wall], columns: [], fixtures: [], doors: [], checks: ['verify'] };
    const draft = { config: { width: 3, depth: 3, height: 2.495 }, entities: [{ id: 'rear', kind: 'wall' }] };
    await pool.query("INSERT INTO design_records(id,user_id,name,layout,draft) VALUES($1,$2,'Saved',$3,$4)", [
      designId,
      owner,
      layout,
      draft,
    ]);
    const read = (revision?: number, user = owner) => transaction(pool, db => readDesignQuote(db, user, designId, revision));
    const state = async () => (await listDesigns(pool, {}, owner)).items[0]?.quoteState;
    assert.equal(await state(), 'recalculate');
    assert.equal((await read()).bom, null);
    await assert.rejects(read(1, other), { reason: 'RESOURCE_NOT_FOUND' });
    await assert.rejects(recalculateDesignQuote(pool, owner, designId, 2), { reason: 'DESIGN_RECORD_CONFLICT' });
    await recalculateDesignQuote(pool, owner, designId, 1);
    const first = await read(1);
    assert.ok(first.bomVersionId && first.bom);
    assert.ok(first.bom.issues?.some(issue => issue.severity === 'warning'));
    await confirmDesignBom(pool, first.bomVersionId, operator, 'Reviewed');
    assert.equal((await read()).review?.description, 'Reviewed');

    const source = {
      layout: draft.config,
      entities: draft.entities,
      artwork: {
        style: 'coast',
        source: 'official',
        accent: '',
        brand: '',
        logo: '',
        product: '',
        title: '',
        subtitle: '',
      },
      faces: {},
      backgroundJobId: null,
    };
    const { checks: _, ...geometry } = layout;
    const common = { ...geometry, walls: [{ ...wall, bare: false, arches: [] }], ruleVersion: first.bom.ruleVersion };
    const full = {
      ...common,
      structureOnly: false,
      brief: { theme: '', decor: '' },
      previewFaces: { 'w1-front': 'wall:Rear:front', 'w1-back': 'wall:Rear:back' },
      artworkFiles: { 'w1-front': 'YQ==', 'w1-back': 'YQ==' },
    };
    const insertModel = (kind: string, payload: object) =>
      pool.query(
        `INSERT INTO design_model_jobs(user_id,design_id,design_revision,status,model_type,layout,source_hash,content_hash,model_object_key,preview_object_keys)
    VALUES($1,$2,1,'succeeded',$3,$4,$5,encode(sha256(convert_to($4::jsonb::text,'UTF8')),'hex'),$6,$7)`,
        [owner, designId, kind, payload, digest(source), kind + '.glb', { front: 'front.png', left: 'left.png', right: 'right.png' }],
      );
    await insertModel('full', full);
    await insertModel('structure', { ...common, structureOnly: true });
    assert.deepEqual(
      (await read(1)).files.map(f => f.kind),
      ['full', 'front', 'left', 'right', 'structure'],
    );
    await pool.query(
      "UPDATE design_model_jobs SET layout=jsonb_set(layout,'{artworkFiles,w1-front}',to_jsonb('new'::text)) WHERE model_type='full'",
    );
    assert.deepEqual(
      (await read()).files.map(f => f.kind),
      ['structure'],
    );
    await insertModel('full', { ...full, ruleVersion: first.bom.ruleVersion + 1 });
    assert.ok((await read()).omissions.includes('full:stale'));

    const logo = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } })
      .png()
      .toBuffer();
    await pool.query('UPDATE design_records SET revision=2,draft=$2 WHERE id=$1', [
      designId,
      { ...draft, artwork: { logo: 'data:image/png;base64,' + logo.toString('base64') } },
    ]);
    await assert.rejects(read(1), { reason: 'DESIGN_RECORD_CONFLICT' });
    const updated = await read(2);
    assert.equal(await state(), 'ready');
    assert.equal(updated.bomVersionId, first.bomVersionId);
    assert.deepEqual(
      updated.files.map(f => f.kind),
      ['logo'],
    );
    assert.equal(updated.files[0]?.inlineData, logo.toString('base64'));

    await pool.query("UPDATE design_records SET revision=3,layout=jsonb_set(layout,'{walls,0,x}','120') WHERE id=$1", [designId]);
    assert.equal((await read()).bomVersionId, null);
    assert.equal(await state(), 'recalculate');
    await recalculateDesignQuote(pool, owner, designId, 3);
    const recalculated = await read(3);
    assert.ok(recalculated.bomVersionId && recalculated.bomVersionId !== first.bomVersionId);
    assert.equal(recalculated.review, null);
    await pool.query("UPDATE design_bom_versions SET bom=jsonb_set(bom,'{engineVersion}',to_jsonb('legacy'::text)) WHERE id=$1", [
      recalculated.bomVersionId,
    ]);
    assert.equal((await read()).bom, null);
    assert.equal(await state(), 'recalculate');
    await recalculateDesignQuote(pool, owner, designId, 3);
    assert.ok((await read()).bom);
    await pool.query("UPDATE design_records SET revision=4,layout=jsonb_set(layout,'{walls,0,length}','999') WHERE id=$1", [designId]);
    const invalid = await read(4);
    assert.equal(invalid.bom, null);
    assert.ok(invalid.issues.some(issue => issue.severity === 'error' && issue.code === 'FS62_WALL_UNSUPPORTED'));
    await assert.rejects(recalculateDesignQuote(pool, owner, designId, 4), { reason: 'DESIGN_BOM_RULES_INVALID' });
  },
);
