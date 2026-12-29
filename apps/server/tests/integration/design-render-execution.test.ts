import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fs62Renderer } from '../../src/modules/design/product-systems/fs62/model.js';
import type { RenderConfig } from '../../src/modules/design/models/types.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { rendererConfig } from '../../src/config.js';
import { dispatchDesignModelJobs, enqueueModel, processDesignModelJob } from '../../src/modules/design/models/model-jobs.js';
import { claimRender, settleRender, recoverDesignModelJobs, classifyFailure } from '../../src/modules/design/models/render-execution.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

test('render budgets and transient classification', () => {
  assert.throws(() => rendererConfig({ DESIGN_RENDER_MODE: 'bridge' }));
  assert.throws(() => rendererConfig({ DESIGN_RENDER_TIMEOUT_MS: '900000' }));
  assert.throws(() => rendererConfig({ DESIGN_RENDER_LEASE_MS: '15000' }));
  assert.equal(rendererConfig({ FS62_BRIDGE_URL: 'http://localhost', DESIGN_RENDER_MODE: 'direct' }).bridgeUrl, '');
  assert.equal(classifyFailure({ $metadata: { httpStatusCode: 503 } }).retryable, true);
  assert.equal(classifyFailure({ code: 'INVALID_ARTWORK' }).retryable, false);
  assert.equal(classifyFailure({ code: 'ECONNRESET' }).retryable, true);
});

test(
  'render dispatch, capacity, retries, interrupted lease and stale completion',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const user = randomUUID(),
      design = randomUUID();
    await pool.query("INSERT INTO users(id,external_user_id,username) VALUES($1,1,'render-test')", [user]);
    await pool.query('INSERT INTO design_records(id,user_id) VALUES ($1,$2)', [design, user]);
    const client = await pool.connect();
    const { id } = await enqueueModel(client, user, design, 'structure', 'a'.repeat(64), {} as never, {
      assets: {},
      fixtures: {},
      stockCodes: [],
    }).finally(() => client.release());
    const config = rendererConfig({ FS62_BRIDGE_URL: 'http://localhost' });
    const publish = async () => {};
    const sent: string[] = [];
    const dispatch = () =>
      dispatchDesignModelJobs(
        pool,
        {
          add: async (_name, _data, opts) => {
            sent.push(opts!.jobId!);
            return {} as never;
          },
        },
        publish,
      );
    const due = async () => pool.query('UPDATE design_model_jobs SET next_retry_at=now() WHERE id=$1', [id]);
    await dispatch();
    await dispatch();
    assert.deepEqual(sent, [id]);
    const first = await claimRender(pool, id, 0, config);
    assert.ok(first);
    assert.equal(await claimRender(pool, id, 0, config), undefined);
    assert.equal(await settleRender(pool, first, 'busy', 'FS62_RENDER_BUSY', 60000, true), 'queued');
    assert.equal(await dispatch(), 0);
    await due();
    await dispatch();
    assert.equal(sent[1], id + '-1');
    const second = await claimRender(pool, id, 1, config);
    assert.ok(second);
    assert.equal(second.attempt, 1);
    assert.notEqual(second.execution, first.execution);
    await settleRender(pool, second, 'retry', 'ECONNRESET', 10000);
    await due();
    const third = await claimRender(pool, id, 2, config);
    assert.ok(third);
    assert.equal(third.execution, second.execution);
    assert.equal(third.resume, true);
    await pool.query("UPDATE design_model_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1", [id]);
    assert.equal(await recoverDesignModelJobs(pool, { getJobState: async () => 'unknown' }, publish), 1);
    await due();
    await dispatch();
    await pool.query("UPDATE design_model_job_outbox SET picked_at=now()-interval '3 minutes' WHERE job_id=$1", [id]);
    await recoverDesignModelJobs(pool, { getJobState: async () => 'failed' }, publish);
    await dispatch();
    const last = await claimRender(pool, id, 4, config);
    assert.ok(last);
    assert.equal(last.attempt, 3);
    assert.equal(last.execution, third.execution);
    assert.equal(await settleRender(pool, third, 'succeeded', null, 0, false, 'old.glb'), undefined);
    assert.equal(await settleRender(pool, last, 'succeeded', null, 0, false, 'new.glb'), 'succeeded');
    assert.equal(await settleRender(pool, third, 'failed', 'STALE'), undefined);
    assert.equal(
      (await pool.query('SELECT model_object_key FROM design_model_jobs WHERE id=$1', [id])).rows[0].model_object_key,
      'new.glb',
    );
    assert.deepEqual(
      (await pool.query('SELECT outcome FROM design_model_job_attempts WHERE job_id=$1 ORDER BY dispatch_version', [id])).rows.map(
        r => r.outcome,
      ),
      ['busy', 'retry', 'interrupted', 'succeeded'],
    );

    const next = await pool.connect();
    const task = await enqueueModel(next, user, design, 'structure', 'b'.repeat(64), {} as never, {
      assets: {},
      fixtures: {},
      stockCodes: [],
    }).finally(() => next.release());
    const executionIds: string[] = [];
    const statuses: string[] = [];
    const deleted: string[] = [];
    let uploads = 0;
    t.mock.method(
      fs62Renderer,
      'render',
      async (_pool: unknown, _storage: unknown, execution: RenderConfig, _job: unknown, work: string) => {
        executionIds.push(execution.executionId!);
        if (executionIds.length === 1) throw Object.assign(new Error(), { code: 'FS62_RENDER_BUSY' });
        await writeFile(join(work, 'structure.glb'), 'test');
      },
    );
    const storage = {
      putBuffer: async () => {
        if (++uploads === 1) throw Object.assign(new Error(), { code: 'ECONNRESET' });
      },
      deleteObject: async (key: string) => {
        deleted.push(key);
      },
    };
    for (let version = 0; version < 3; version++) {
      await pool.query('UPDATE design_model_jobs SET next_retry_at=now() WHERE id=$1', [task.id]);
      await processDesignModelJob(
        pool,
        storage as never,
        config,
        task.id,
        async (_, status) => {
          statuses.push(status);
        },
        version,
      );
    }
    assert.deepEqual(statuses, ['running', 'queued', 'running', 'queued', 'running', 'succeeded']);
    assert.notEqual(executionIds[0], executionIds[1]);
    assert.equal(executionIds[1], executionIds[2]);
    assert.equal(deleted.length, 1);
    const saved = (await pool.query('SELECT attempt_count,model_object_key FROM design_model_jobs WHERE id=$1', [task.id])).rows[0];
    assert.equal(saved.attempt_count, 2);
    assert.notEqual(deleted[0], saved.model_object_key);
    assert.ok(saved.model_object_key.endsWith('/structure.glb'));
  },
);
