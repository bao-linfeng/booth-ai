import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Queue } from 'bullmq';
import { transaction } from '../../src/infra/database.js';
import { DESIGN_LAYOUT_TASK_NAME } from '../../src/infra/queue.js';
import type { BoothPlanResult } from '../../src/modules/design/concepts/prompt.js';
import { dispatchLayoutJobs, enqueueLayoutJob, processLayoutJob, recoverLayoutJobs } from '../../src/modules/design/layouts/jobs.js';
import { GenerationInterruptedError } from '../../src/modules/generation/execution.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

test(
  'layout outbox, inference and revision fence survive redelivery, interruption and replacement',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const userId = randomUUID(),
      browser = randomUUID(),
      designId = randomUUID();
    const dimensions = { width: 6, depth: 3, height: 3, storageCorner: '' };
    const input = { designId, userId, requestId: randomUUID(), revision: 1, assetIds: [randomUUID()], dimensions };
    const plan: BoothPlanResult = {
      summary: 'test',
      checks: ['check'],
      entrance: 'left',
      walls: [],
      fixtures: [],
      storageRooms: [],
      topStructures: [],
    };
    await pool.query("INSERT INTO users(id,external_user_id,username) VALUES($1,1,'layout-owner')", [userId]);
    await pool.query('INSERT INTO design_browsers(id,user_id,token_hash,guest_hash) VALUES($1,$2,$3,$4)', [
      browser,
      userId,
      randomUUID(),
      randomUUID(),
    ]);
    await pool.query(
      `INSERT INTO design_records(id,user_id,browser_id,origin_browser_id,status,source_type,request_id,saved_at,draft)
    VALUES($1,$2,$3,$3,'draft','reference',$4,NULL,$5)`,
      [designId, userId, browser, input.requestId, { title: 'original' }],
    );
    const snapshot = async () =>
      (await pool.query('SELECT revision,draft,layout_job_id FROM design_records WHERE id=$1', [designId])).rows[0];
    const job = async (id: string) =>
      (await pool.query('SELECT status,stage,reason,result FROM design_layout_jobs WHERE id=$1', [id])).rows[0];
    const events: unknown[] = [];
    const publish = async (_id: string, event: unknown) => {
      events.push(event);
    };
    await assert.rejects(
      transaction(pool, async db => {
        await enqueueLayoutJob(db, input);
        assert.equal((await pool.query('SELECT * FROM design_layout_job_outbox')).rowCount, 0);
        throw new Error('rollback');
      }),
      /rollback/,
    );
    assert.equal((await pool.query('SELECT * FROM design_layout_jobs')).rowCount, 0);
    assert.equal((await snapshot()).layout_job_id, null);
    const id = await transaction(pool, db => enqueueLayoutJob(db, input));
    assert.equal(await transaction(pool, db => enqueueLayoutJob(db, input)), id);
    const delivered: string[] = [];
    const queue = {
      add: async (name: string, data: { jobId: string }, options: { jobId: string }) => {
        assert.equal(name, DESIGN_LAYOUT_TASK_NAME);
        assert.equal(options.jobId, data.jobId);
        delivered.push(data.jobId);
      },
    } as unknown as Pick<Queue, 'add'>;
    await assert.rejects(
      dispatchLayoutJobs(pool, {
        add: async () => {
          throw new Error('redis down');
        },
      }),
      /redis down/,
    );
    assert.equal((await job(id)).status, 'pending');
    await pool.query('UPDATE design_layout_job_outbox SET next_attempt_at=now()');
    await Promise.all([dispatchLayoutJobs(pool, queue), dispatchLayoutJobs(pool, queue)]);
    assert.deepEqual(delivered, [id]);

    let calls = 0;
    const run = () =>
      processLayoutJob(
        pool,
        id,
        async (data, progress) => {
          calls++;
          assert.deepEqual(data.dimensions, dimensions);
          assert.deepEqual(data.assetIds, input.assetIds);
          assert.equal((await snapshot()).layout_job_id, id);
          await progress('generating');
          assert.equal((await job(id)).stage, 'generating');
          return plan;
        },
        publish,
      );
    await Promise.all([run(), run()]);
    await run();
    assert.equal(calls, 1);
    assert.deepEqual(await snapshot(), { revision: 2, draft: { title: 'original', plan }, layout_job_id: id });
    assert.deepEqual(await job(id), { status: 'succeeded', stage: null, reason: null, result: plan });
    assert.deepEqual(events, [
      { status: 'generating', stage: 'generating', reason: null },
      { status: 'succeeded', stage: null, reason: null },
    ]);

    const start = () =>
      transaction(pool, async db => {
        const revision = (await db.query('UPDATE design_records SET revision=revision+1 WHERE id=$1 RETURNING revision', [designId]))
          .rows[0].revision;
        return enqueueLayoutJob(db, { ...input, revision, requestId: randomUUID() });
      });
    const failed = await start();
    await processLayoutJob(
      pool,
      failed,
      async () => {
        throw Object.assign(new Error('upstream'), { reason: 'BOOTH_PLAN_PROVIDER_TIMEOUT' });
      },
      publish,
    );
    assert.equal((await job(failed)).reason, 'BOOTH_PLAN_PROVIDER_TIMEOUT');
    assert.equal((await snapshot()).revision, 3);
    const stale = await start();
    let newer = '';
    await processLayoutJob(
      pool,
      stale,
      async () => {
        newer = await start();
        return { ...plan, summary: 'old' };
      },
      publish,
    );
    assert.equal((await job(stale)).status, 'cancelled');
    assert.equal((await snapshot()).layout_job_id, newer);
    assert.equal((await snapshot()).revision, 5);
    assert.deepEqual((await snapshot()).draft.plan, plan);

    const draining = new AbortController();
    await assert.rejects(
      processLayoutJob(
        pool,
        newer,
        async (_, progress) => {
          draining.abort();
          await progress('generating');
          return plan;
        },
        publish,
        draining.signal,
      ),
      GenerationInterruptedError,
    );
    assert.equal((await job(newer)).status, 'pending');
    await processLayoutJob(
      pool,
      newer,
      async () => {
        await pool.query("UPDATE design_layout_jobs SET updated_at=now()-interval '11 minutes' WHERE id=$1", [newer]);
        assert.equal(await recoverLayoutJobs(pool, publish), 1);
        return plan;
      },
      publish,
    );
    assert.equal((await job(newer)).reason, 'BOOTH_PLAN_INTERRUPTED');
    assert.equal((await snapshot()).revision, 5);
    const discarded = await start();
    await processLayoutJob(
      pool,
      discarded,
      async () => {
        await pool.query("UPDATE design_records SET status='discarded',browser_id=NULL,discarded_at=now() WHERE id=$1", [designId]);
        return { ...plan, summary: 'late' };
      },
      publish,
    );
    assert.equal((await job(discarded)).status, 'cancelled');
    assert.equal((await snapshot()).revision, 6);
    assert.deepEqual((await snapshot()).draft.plan, plan);
  },
);
