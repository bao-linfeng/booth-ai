import type pg from 'pg';
import type { Queue } from 'bullmq';
import { transaction } from '../../../infra/database.js';
import { DESIGN_LAYOUT_TASK_NAME } from '../../../infra/queue.js';
import { GenerationInterruptedError, publishGeneration, throwIfDraining } from '../../generation/execution.js';
import type { BoothPlanResult } from '../concepts/prompt.js';
import type { inferBoothPlan } from './service.js';

type Input = { userId: string; assetIds: string[]; dimensions: Parameters<typeof inferBoothPlan>[5] };
type Infer = (input: Input, progress: NonNullable<Parameters<typeof inferBoothPlan>[6]>) => Promise<BoothPlanResult>;
type Publish = (jobId: string, event: unknown) => Promise<void>;

// The caller holds the draft lock. Snapshot inputs and commit the outbox with the draft and job.
export async function enqueueLayoutJob(
  db: pg.PoolClient,
  input: Input & { designId: string; requestId: string; revision: number },
): Promise<string> {
  const { designId, userId, requestId, revision, assetIds, dimensions } = input;
  const created = await db.query<{ id: string }>(
    `INSERT INTO design_layout_jobs(design_id,user_id,request_id,input_revision,asset_ids,dimensions)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(design_id,request_id) DO NOTHING RETURNING id`,
    [designId, userId, requestId, revision, assetIds, dimensions],
  );
  const id = created.rows[0]?.id;
  if (!id) {
    const existing = await db.query<{ id: string }>(
      'SELECT id FROM design_layout_jobs WHERE design_id=$1 AND user_id=$2 AND request_id=$3',
      [designId, userId, requestId],
    );
    if (existing.rows[0]) return existing.rows[0].id;
    throw Object.assign(new Error('Layout request conflict'), { statusCode: 409, reason: 'DESIGN_DRAFT_CONFLICT' });
  }
  const attached = await db.query(
    `UPDATE design_records SET layout_job_id=$3 WHERE id=$1 AND user_id=$2 AND revision=$4 AND status='draft' AND browser_id IS NOT NULL`,
    [designId, userId, id, revision],
  );
  if (!attached.rowCount) throw Object.assign(new Error('Layout draft conflict'), { statusCode: 409, reason: 'DESIGN_DRAFT_CONFLICT' });
  await db.query('INSERT INTO design_layout_job_outbox(job_id) VALUES($1)', [id]);
  return id;
}

// A short lease also covers a crash or Redis loss after add(). BullMQ deduplicates until the job is claimed.
export async function dispatchLayoutJobs(pool: pg.Pool, queue: Pick<Queue, 'add'>) {
  const due = await pool.query<{ id: string; status: string }>(`
    UPDATE design_layout_job_outbox o SET next_attempt_at=now()+interval '30 seconds'
    FROM (SELECT job_id FROM design_layout_job_outbox WHERE next_attempt_at<=now()
      ORDER BY next_attempt_at LIMIT 10 FOR UPDATE SKIP LOCKED) due
    JOIN design_layout_jobs j ON j.id=due.job_id WHERE o.job_id=due.job_id RETURNING j.id,j.status`);
  for (const { id, status } of due.rows) {
    if (status === 'pending') {
      await queue.add(DESIGN_LAYOUT_TASK_NAME, { jobId: id }, { jobId: id, removeOnFail: true });
    } else if (status !== 'generating') {
      await pool.query('DELETE FROM design_layout_job_outbox WHERE job_id=$1', [id]);
    }
  }
}

const current = `d.id=j.design_id AND d.layout_job_id=j.id AND d.user_id=j.user_id AND d.status='draft'
 AND d.browser_id IS NOT NULL AND d.revision=j.input_revision`;

async function settle(pool: pg.Pool, id: string, outcome: { result: BoothPlanResult } | { reason: string }) {
  return transaction(pool, async db => {
    // Match API lock order: draft before job. Never hold either lock while waiting for AI or Redis.
    const draft = await db.query(
      `SELECT d.id FROM design_records d JOIN design_layout_jobs j ON ${current}
       WHERE j.id=$1 FOR UPDATE OF d`,
      [id],
    );
    const status = !draft.rowCount ? 'cancelled' : 'result' in outcome ? 'succeeded' : 'failed';
    const result = draft.rowCount && 'result' in outcome ? outcome.result : null;
    const reason = draft.rowCount && 'reason' in outcome ? outcome.reason : null;
    const updated = await db.query(
      `UPDATE design_layout_jobs SET status=$2,stage=NULL,reason=$3,result=$4,updated_at=clock_timestamp()
       WHERE id=$1 AND status='generating' RETURNING design_id`,
      [id, status, reason, result],
    );
    if (!updated.rowCount) return;
    if (result)
      await db.query(
        `UPDATE design_records SET draft=jsonb_set(coalesce(draft,'{}'::jsonb),'{plan}',$2::jsonb),
       revision=revision+1,updated_at=clock_timestamp() WHERE id=$1`,
        [updated.rows[0].design_id, result],
      );
    return { status, stage: null, reason };
  });
}

export async function processLayoutJob(pool: pg.Pool, id: string, infer: Infer, publish: Publish, draining?: AbortSignal) {
  throwIfDraining(draining);
  const claimed = await pool.query<Input & { active: boolean }>(
    `
    UPDATE design_layout_jobs j SET status='generating',updated_at=clock_timestamp()
      FROM design_records d WHERE j.id=$1 AND j.status='pending' AND d.id=j.design_id
      RETURNING j.user_id AS "userId", j.asset_ids AS "assetIds", j.dimensions, (${current}) AS active`,
    [id],
  );
  const job = claimed.rows[0];
  if (!job) return;
  let outcome: { result: BoothPlanResult } | { reason: string };
  try {
    if (!job.active) throw new Error('Stale draft');
    const result = await infer(job, async stage => {
      if (stage !== 'validating') throwIfDraining(draining);
      const progress = await pool.query(
        `UPDATE design_layout_jobs j SET stage=$2,updated_at=clock_timestamp() FROM design_records d
         WHERE j.id=$1 AND j.status='generating' AND ${current}`,
        [id, stage],
      );
      if (!progress.rowCount) throw new Error('Stale draft');
      await publishGeneration(publish, id, { status: 'generating', stage, reason: null });
    });
    outcome = { result };
  } catch (error) {
    if (error instanceof GenerationInterruptedError) {
      await pool.query(
        "UPDATE design_layout_jobs SET status='pending',stage=NULL,updated_at=clock_timestamp() WHERE id=$1 AND status='generating'",
        [id],
      );
      throw error;
    }
    const reason = error instanceof Error && 'reason' in error ? error.reason : undefined;
    outcome = { reason: typeof reason === 'string' && /^BOOTH_PLAN_[A-Z_]+$/.test(reason) ? reason : 'BOOTH_PLAN_INTERRUPTED' };
  }
  const event = await settle(pool, id, outcome);
  if (event) await publishGeneration(publish, id, event);
}

// Never replay a potentially billable call after a crash. The original draft remains available for an explicit retry.
export async function recoverLayoutJobs(pool: pg.Pool, publish: Publish) {
  const stale = await pool.query<{ id: string }>(`UPDATE design_layout_jobs SET status='failed',stage=NULL,
    reason='BOOTH_PLAN_INTERRUPTED',updated_at=clock_timestamp()
    WHERE status='generating' AND updated_at<now()-interval '10 minutes' RETURNING id`);
  for (const { id } of stale.rows)
    await publishGeneration(publish, id, { status: 'failed', stage: null, reason: 'BOOTH_PLAN_INTERRUPTED' });
  return stale.rowCount;
}
