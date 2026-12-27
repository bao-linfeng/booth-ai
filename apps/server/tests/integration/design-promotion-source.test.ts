import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { transaction } from '../../src/infra/database.js';
import { confirmDesignBom } from '../../src/modules/design/bom/bom-versions.js';
import { listPromotionOptions, readPromotionSource } from '../../src/modules/design/records/promotion.js';
import { readDesignQuote } from '../../src/modules/design/records/quote.js';
import { projectTestPool } from '../helpers/project-fixtures.js';
import { promotionFixture } from '../helpers/promotion-fixture.js';

const config = { enabled: true, assetsDirectory: 'test', blenderExecutable: 'test', bridgeUrl: '', bridgeTokenFile: '' };
test(
  'promotion gates saved artifacts, isolates replacement renders and removes source references',
  {
    skip: !process.env.PROJECT_TEST_DATABASE_URL,
  },
  async t => {
    const pool = await projectTestPool(t);
    const { input, adminId, userId, previews } = await promotionFixture(pool, false);
    const { designId, fullModelJobId, structureModelJobId, bomVersionId } = input;
    const read = (changes: Partial<Parameters<typeof readPromotionSource>[1]> = {}) =>
      transaction(pool, db => readPromotionSource(db, { ...input, ...changes }, config));
    const options = { revision: 1, fullModelJobId, structureModelJobId, bomVersionId };
    assert.deepEqual(await listPromotionOptions(pool, designId), options);
    await assert.rejects(read({ expectedRevision: 2 }), { reason: 'DESIGN_RECORD_CONFLICT' });
    await assert.rejects(read({ bomVersionId: randomUUID() }), { reason: 'DESIGN_PROMOTION_BOM_INVALID' });
    await assert.rejects(read(), { reason: 'DESIGN_PROMOTION_REVIEW_REQUIRED' });
    await confirmDesignBom(pool, bomVersionId, adminId, 'Reviewed');
    await assert.rejects(read({ structureModelJobId: fullModelJobId }), { reason: 'DESIGN_PROMOTION_MODEL_INVALID' });
    const full = await read();
    assert.equal(full.status, 'ready');
    assert.equal(full.files.length, 5);
    assert.doesNotMatch(JSON.stringify([full.layout, full.draft, full.bom]), /Rear|PRIVATE|conceptJobId|verify/);
    assert.equal(full.draft.entities[0]?.y, 2938);
    assert.match(full.draft.faces['wall-1']!.image, /^data:image\/jpeg;base64,/);
    const replacement = { mode: 'structure' as const, fullModelJobId: undefined, requestKey: randomUUID() };
    const pending = await read(replacement);
    assert.equal(pending.status, 'rendering');
    assert.notEqual(pending.fullModelJobId, fullModelJobId);
    assert.deepEqual(await read(replacement), pending);
    const generated = await pool.query(
      `SELECT j.layout FROM design_model_jobs j JOIN design_model_job_outbox o ON o.job_id=j.id WHERE j.id=$1`,
      [pending.fullModelJobId],
    );
    assert.equal(generated.rowCount, 1);
    assert.doesNotMatch(JSON.stringify(generated.rows[0].layout), /Rear|PRIVATE|conceptJobId|verify/);
    await pool.query("UPDATE design_model_jobs SET status='succeeded',model_object_key='official.glb',preview_object_keys=$2 WHERE id=$1", [
      pending.fullModelJobId,
      previews,
    ]);
    const result = await read(replacement);
    assert.equal(result.status, 'ready');
    assert.notEqual(full.draft.faces['wall-1']!.image, result.draft.faces['wall-1']!.image);
    assert.equal(result.files.find(f => f.kind === 'full')?.objectKey, 'official.glb');
    assert.deepEqual(await listPromotionOptions(pool, designId), options);
    const quote = await transaction(pool, db => readDesignQuote(db, userId, designId, 1));
    assert.equal(quote.files.find(f => f.kind === 'full')?.versionId, fullModelJobId);
    await pool.query("UPDATE design_model_jobs SET preview_object_keys=preview_object_keys-'left' WHERE id=$1", [fullModelJobId]);
    await assert.rejects(read(), { reason: 'DESIGN_PROMOTION_MODEL_INVALID' });
    await pool.query("UPDATE design_records SET draft=jsonb_set(draft,'{entities,0,y}','33') WHERE id=$1", [designId]);
    await assert.rejects(read(replacement), { reason: 'DESIGN_DRAFT_LAYOUT_REQUIRED' });
    await pool.query('UPDATE design_records SET archived=true WHERE id=$1', [designId]);
    await assert.rejects(listPromotionOptions(pool, designId), { reason: 'RESOURCE_NOT_FOUND' });
    await assert.rejects(read(), { reason: 'RESOURCE_NOT_FOUND' });
  },
);
