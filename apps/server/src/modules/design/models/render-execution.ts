import type pg from 'pg';
import type { Queue } from 'bullmq';
import type { DesignModelJobStatus, ModelJob, RenderConfig } from './types.js';

export type Publish = (jobId: string, status: DesignModelJobStatus) => Promise<void>;
type Claim = ModelJob & {
  revision: number;
  version: number;
  execution: string;
  resume: boolean;
  attempt: number;
  limit: number;
  elapsed: number;
};
export function deliveryId(id: string, version: number) {
  return version ? id + '-' + version : id;
}

export async function claimRender(pool: pg.Pool, id: string, version: number, config: RenderConfig) {
  const result = await pool.query<Claim>(
    `
    WITH candidate AS (
      SELECT id, execution_id IS NOT NULL AS resume, coalesce(next_retry_at,created_at) AS queued_at
      FROM design_model_jobs WHERE id=$1 AND dispatch_version=$2 AND status IN ('pending','queued')
        AND (next_retry_at IS NULL OR next_retry_at<=now()) FOR UPDATE
    ), claimed AS (
      UPDATE design_model_jobs j SET status='running',started_at=coalesce(started_at,now()), updated_at=now(),
        heartbeat_at=now(),lease_expires_at=now()+$3*interval '1 millisecond',
        execution_id=coalesce(execution_id,gen_random_uuid()),attempt_count=attempt_count+1,
        max_attempts=coalesce(max_attempts,$4),next_retry_at=NULL
      FROM candidate c WHERE j.id=c.id RETURNING j.*,c.resume,c.queued_at
    ), recorded AS (
      INSERT INTO design_model_job_attempts(job_id,dispatch_version,execution_id,renderer,queued_at)
      SELECT id,dispatch_version,execution_id,$5,queued_at FROM claimed
    )
    SELECT id,design_revision AS revision,user_id AS "userId",design_id AS "designId",layout,render_resources AS resources,model_type AS "modelType",status,
      dispatch_version AS version,replace(execution_id::text,'-','') AS execution,resume,
      attempt_count AS attempt,max_attempts AS "limit", extract(epoch FROM now()-started_at)*1000 AS elapsed
    FROM claimed`,
    [id, version, config.leaseMs ?? 90000, config.maxAttempts ?? 3, config.bridgeUrl ? 'bridge' : 'direct'],
  );
  return result.rows[0];
}

export function heartbeat(pool: pg.Pool, job: Claim, config: RenderConfig) {
  const controller = new AbortController();
  let pending = false;
  const timer = setInterval(async () => {
    if (pending) return;
    pending = true;
    try {
      const result = await pool.query(
        `UPDATE design_model_jobs SET heartbeat_at=now(),updated_at=now(),
        lease_expires_at=now()+$3*interval '1 millisecond'
        WHERE id=$1 AND dispatch_version=$2 AND status='running' AND lease_expires_at>now()`,
        [job.id, job.version, config.leaseMs ?? 90000],
      );
      if (!result.rowCount) controller.abort();
    } catch {
      controller.abort();
    } finally {
      pending = false;
    }
  }, config.heartbeatMs ?? 15000);
  return { signal: controller.signal, stop: () => clearInterval(timer) };
}

export function classifyFailure(error: unknown) {
  const e = error as
    | { code?: string; retryable?: boolean; restart?: boolean; $metadata?: { httpStatusCode?: number }; name?: string }
    | undefined;
  const code = e?.code ?? '';
  const transient =
    ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', 'EPIPE'].includes(code) ||
    e?.name === 'TimeoutError' ||
    [429, 500, 502, 503, 504].includes(e?.$metadata?.httpStatusCode ?? 0);
  return {
    code: /^[A-Z][A-Z0-9_]{1,79}$/.test(code) ? code : transient ? 'FS62_RENDER_TRANSIENT' : 'FS62_RENDER_FAILED',
    retryable: e?.retryable ?? transient,
    restart: e?.restart === true,
  };
}

// Atomically close the attempt, fence old deliveries and re-arm the existing outbox row.
export async function settleRender(
  pool: pg.Pool,
  job: Pick<Claim, 'id' | 'version'>,
  outcome: 'succeeded' | 'failed' | 'busy' | 'retry' | 'interrupted',
  code: string | null,
  delay = 0,
  restart = false,
  modelKey?: string,
  previews?: Record<string, string> | null,
  manifest?: Record<string, unknown>,
) {
  const result = await pool.query<{ status: DesignModelJobStatus }>(
    `
    WITH finished AS (
      UPDATE design_model_jobs SET
        status=CASE WHEN $3='succeeded' THEN 'succeeded'
                    WHEN $5::int=0 THEN 'failed'
                    ELSE 'queued' END,
        attempt_count=attempt_count-CASE WHEN $3='busy' THEN 1 ELSE 0 END,
        dispatch_version=dispatch_version+1,lease_expires_at=NULL,updated_at=now(),
        execution_id=CASE WHEN $6 AND $5>0 THEN NULL ELSE execution_id END,
        model_object_key=$7,preview_object_keys=$8::jsonb,render_manifest=$9::jsonb,
        error_code=CASE WHEN $5=0 THEN $4::text END,
        error_message=CASE WHEN $5=0 AND $4::text IS NOT NULL THEN '三维模型生成失败，请稍后重试。' END,
        completed_at=CASE WHEN $5=0 THEN now() END,
        next_retry_at=CASE WHEN $5>0 THEN now()+$5*interval '1 millisecond' END
      WHERE id=$1 AND dispatch_version=$2 AND status='running'
        AND (CASE WHEN $3='interrupted' THEN coalesce(lease_expires_at,updated_at+interval '30 minutes')<=now()
              ELSE lease_expires_at>now() END)
      RETURNING id,status
    ), recorded AS (
      UPDATE design_model_job_attempts a SET finished_at=now(),outcome=$3,error_code=$4
      FROM finished f WHERE a.job_id=f.id AND a.dispatch_version=$2
    ), scheduled AS (
      INSERT INTO design_model_job_outbox(job_id) SELECT id FROM finished WHERE status='queued'
      ON CONFLICT(job_id) DO UPDATE SET picked_at=NULL,created_at=now()
    ) SELECT status FROM finished`,
    [job.id, job.version, outcome, code, delay, restart, modelKey ?? null, previews ? JSON.stringify(previews) : null, manifest ?? null],
  );
  return result.rows[0]?.status;
}

export async function recoverDesignModelJobs(pool: pg.Pool, queue: Pick<Queue, 'getJobState'>, publish: Publish) {
  const expired = await pool.query<{ id: string; version: number; retry: boolean }>(`
    SELECT id,dispatch_version AS version,attempt_count<coalesce(max_attempts,0) AS retry
    FROM design_model_jobs WHERE status='running' AND coalesce(lease_expires_at,updated_at+interval '30 minutes')<=now()
    ORDER BY lease_expires_at LIMIT 50`);
  for (const job of expired.rows) {
    const status = await settleRender(pool, job, 'interrupted', 'FS62_RENDER_INTERRUPTED', job.retry ? 1 : 0);
    if (status) await publish(job.id, status);
  }

  // Redis may lose a delivery, or retain its final state after a worker dies before claiming it.
  const queued = await pool.query<{ id: string; version: number }>(`
    SELECT j.id,j.dispatch_version AS version FROM design_model_jobs j JOIN design_model_job_outbox o ON o.job_id=j.id
    WHERE j.status='queued' AND o.picked_at<now()-interval '2 minutes' ORDER BY o.picked_at LIMIT 25`);
  for (const job of queued.rows) {
    const state = await queue.getJobState(deliveryId(job.id, job.version));
    if (['unknown', 'failed', 'completed'].includes(state)) {
      await pool.query(
        `WITH reset AS (
        UPDATE design_model_jobs SET dispatch_version=dispatch_version+1,updated_at=now()
        WHERE id=$1 AND dispatch_version=$2 AND status='queued' RETURNING id
      ) UPDATE design_model_job_outbox SET picked_at=NULL WHERE job_id IN (SELECT id FROM reset)`,
        [job.id, job.version],
      );
    } else {
      await pool.query('UPDATE design_model_job_outbox SET picked_at=now() WHERE job_id=$1 AND picked_at IS NOT NULL', [job.id]);
    }
  }
  return expired.rowCount ?? 0;
}
