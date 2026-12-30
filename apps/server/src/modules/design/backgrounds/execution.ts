import { createHash } from 'node:crypto';
import type pg from 'pg';
import { downloadGeneratedImage, imageAdapter } from '../../../infra/ai/protocols.js';
import { activeAiModels } from '../../../infra/ai/config.js';
import { ImageGenerationError, normalizeGeneratedImage, isOutputAspect } from '../../../infra/ai/image.js';
import { transaction } from '../../../infra/database.js';
import { claimGeneration, lockRunningLease, publishGeneration, refreshGeneration, throwIfDraining } from '../../generation/execution.js';
import { CreditInvariantError, terminalCreditJob } from '../../credits/service.js';
import { jobLedger, lockCreditJob } from '../../generation/credit-jobs.js';
import { createRenditionsOrDefer } from '../../media/renditions.js';
import { logger } from '../../../infra/logger.js';
import { canvasArtworkResultFiles } from './queries.js';
import {
  CANVAS_ARTWORK_FILE,
  DIRECTIONS,
  DIRECTION_LABELS,
  type CanvasArtworkConfig,
  type CanvasArtworkJob,
  type CanvasArtworkRun,
  type CanvasArtworkSnapshot,
  type CanvasArtworkStorage,
  type PublishCanvasArtworkEvent,
} from './types.js';

const creditJob = (run: CanvasArtworkRun) => ({ kind: 'canvas_artwork', id: run.jobId }) as const;
const GENERATING_PHASE = 'generating';

async function loadCanvasArtworkJob(database: pg.Pool, jobId: string): Promise<CanvasArtworkJob> {
  const job = (
    await database.query<CanvasArtworkJob>(
      `SELECT request_id AS "requestId", user_id AS "userId",
       unit_credits AS "unitCredits", generation_snapshot AS snapshot, status
       FROM design_background_jobs WHERE id = $1`,
      [jobId],
    )
  ).rows[0];
  if (!job) throw new Error('Canvas artwork job not found');
  return job;
}

async function updateDirection(
  run: CanvasArtworkRun,
  direction: string,
  status: string,
  url: string | null = null,
  reason: string | null = null,
) {
  await transaction(run.database, async client => {
    await lockRunningLease(client, creditJob(run), run.lease);
    await client.query(
      'UPDATE design_background_job_directions SET status=$3, generated_url=$4, reason=$5, updated_at=now() WHERE job_id=$1 AND direction=$2',
      [run.jobId, direction, status, url, reason],
    );
  });
}

async function failDirection(run: CanvasArtworkRun, direction: string, reason: string) {
  await updateDirection(run, direction, 'failed', null, reason);
  await publishGeneration(run.publish, run.jobId, { direction, status: 'failed', reason });
}

async function failAllDirections(database: pg.Pool, jobId: string) {
  await database.query(
    `UPDATE design_background_job_directions SET status='failed', reason='LEGACY_CONTEXT_UNAVAILABLE'
     WHERE job_id = $1 AND status <> 'succeeded'`,
    [jobId],
  );
}

async function generateDirectionUrl(
  run: CanvasArtworkRun,
  snapshot: CanvasArtworkSnapshot,
  direction: string,
): Promise<string | undefined> {
  const { database, jobId, deadline, log } = run;
  const model = (await activeAiModels(database, 'design_background', run.config.aiModelEncryptionKey)).find(
    m => m.id === snapshot.model.id && m.revision === snapshot.model.revision,
  );
  if (!model) {
    await failDirection(run, direction, 'MODEL_UNAVAILABLE');
    return undefined;
  }
  await updateDirection(run, direction, 'submitting');
  await publishGeneration(run.publish, run.jobId, { direction, status: 'submitting' });
  const dirKey = direction as keyof typeof snapshot.directionPrompts;
  const prompt =
    snapshot.directionPrompts[dirKey] ??
    `为展台${DIRECTION_LABELS[dirKey as keyof typeof DIRECTION_LABELS] ?? direction}生成画面背景底图。`;
  let providerRequestId: string | undefined;
  let url: string;
  const started = Date.now();
  try {
    const generated = await imageAdapter(model).edit(model, {
      prompt,
      count: 1,
      deadline,
      onProviderRequest: async id => {
        providerRequestId = id;
        await database.query('UPDATE design_background_job_directions SET provider_request_id=$3 WHERE job_id=$1 AND direction=$2', [
          jobId,
          direction,
          id,
        ]);
      },
    });
    if (!generated[0]) throw new ImageGenerationError('PROVIDER_NO_IMAGE');
    url = generated[0];
    log.info(
      { direction, modelId: model.id, protocol: model.protocol, providerRequestId, ms: Date.now() - started },
      'Canvas artwork provider request completed',
    );
  } catch (error) {
    const reason = error instanceof ImageGenerationError ? error.code : 'PROVIDER_OUTCOME_UNKNOWN';
    log.warn(
      { direction, modelId: model.id, protocol: model.protocol, providerRequestId, code: reason, ms: Date.now() - started },
      'Canvas artwork provider request failed',
    );
    if (error instanceof ImageGenerationError && error.retryable && !error.outcomeUnknown) {
      await updateDirection(run, direction, 'pending');
      throw error;
    }
    await failDirection(run, direction, reason);
    return undefined;
  }
  await updateDirection(run, direction, 'generated', url);
  await publishGeneration(run.publish, run.jobId, { direction, status: 'generated' });
  return url;
}

async function fetchDirectionImage(run: CanvasArtworkRun, direction: string, url: string) {
  try {
    const bytes = await downloadGeneratedImage(url, run.deadline);
    const image = await normalizeGeneratedImage(bytes, 1, 1, 'jpeg');
    if (!isOutputAspect(image.width, image.height)) throw new ImageGenerationError('IMAGE_ASPECT_INVALID');
    return image;
  } catch (error) {
    if (error instanceof ImageGenerationError && error.retryable) throw error;
    const reason =
      error instanceof ImageGenerationError ? error.code.replace(/^IMAGE_/, 'CANVAS_ARTWORK_') : 'CANVAS_ARTWORK_IMAGE_INVALID';
    await failDirection(run, direction, reason);
    return undefined;
  }
}

async function storeDirectionResult(
  run: CanvasArtworkRun,
  direction: string,
  index: number,
  image: { bytes: Buffer; width: number; height: number },
) {
  const { database, jobId, storage } = run;
  const filename = `${direction}.${CANVAS_ARTWORK_FILE.extension}`;
  const objectKey = `canvas-artwork-results/${jobId}/${filename}`;
  const checksum = createHash('sha256').update(image.bytes).digest('hex');
  await refreshGeneration(database, creditJob(run), run.lease, GENERATING_PHASE);
  await storage.putBuffer(objectKey, image.bytes, CANVAS_ARTWORK_FILE.mimeType, undefined, checksum);
  const renditions = await createRenditionsOrDefer(storage, objectKey, image.bytes, run.log);
  await transaction(database, async client => {
    await lockRunningLease(client, creditJob(run), run.lease);
    await client.query(
      `INSERT INTO design_background_job_results(job_id, direction, ordinal, object_key, original_filename,
       mime_type, byte_size, checksum, width_px, height_px, renditions)
       VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (job_id, direction) DO UPDATE
         SET object_key=$4, original_filename=$5, mime_type=$6, byte_size=$7,
             checksum=$8, width_px=$9, height_px=$10, renditions=$11`,
      [
        jobId,
        direction,
        index + 1,
        objectKey,
        filename,
        CANVAS_ARTWORK_FILE.mimeType,
        image.bytes.length,
        checksum,
        image.width,
        image.height,
        renditions ? JSON.stringify(renditions) : null,
      ],
    );
    await client.query(
      `UPDATE design_background_job_directions SET status='succeeded', generated_url=NULL, reason=NULL, updated_at=now()
       WHERE job_id=$1 AND direction=$2`,
      [jobId, direction],
    );
  });
}

async function processDirection(run: CanvasArtworkRun, snapshot: CanvasArtworkSnapshot, direction: string, index: number) {
  await refreshGeneration(run.database, creditJob(run), run.lease, GENERATING_PHASE);
  const state = (
    await run.database.query<{ status: string; url: string | null }>(
      'SELECT status, generated_url AS url FROM design_background_job_directions WHERE job_id=$1 AND direction=$2',
      [run.jobId, direction],
    )
  ).rows[0];
  if (!state || state.status === 'succeeded' || state.status === 'failed') return;
  if (state.status === 'submitting') {
    await failDirection(run, direction, 'PROVIDER_OUTCOME_UNKNOWN');
    return;
  }
  if (!state.url) throwIfDraining(run.draining);
  const url = state.url ?? (await generateDirectionUrl(run, snapshot, direction));
  if (!url) return;
  const image = await fetchDirectionImage(run, direction, url);
  if (!image) return;
  await storeDirectionResult(run, direction, index, image);
  await publishGeneration(run.publish, run.jobId, { direction, status: 'succeeded' });
}

async function generateAllDirections(run: CanvasArtworkRun) {
  const { snapshot } = run.job;
  if (!snapshot) {
    await failAllDirections(run.database, run.jobId);
    return;
  }
  await refreshGeneration(run.database, creditJob(run), run.lease, GENERATING_PHASE);
  await publishGeneration(run.publish, run.jobId, { status: 'running', phase: GENERATING_PHASE });
  const errors: unknown[] = [];
  for (const [index, direction] of DIRECTIONS.entries()) {
    if (errors.length) break;
    try {
      await processDirection(run, snapshot, direction, index);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw errors[0];
}

export async function settleCanvasArtworkJob(
  database: pg.Pool,
  jobId: string,
  lease?: string,
  publish: PublishCanvasArtworkEvent = async () => {},
) {
  const event = await transaction(database, async client => {
    const job = await lockCreditJob(client, { kind: 'canvas_artwork', id: jobId });
    if (!job || terminalCreditJob(job.status)) return;
    if (lease ? job.leaseToken !== lease : job.leaseUntil && new Date(job.leaseUntil).getTime() > Date.now())
      throw new ImageGenerationError('GENERATION_LEASE_BUSY', true);
    const files = await canvasArtworkResultFiles(client, jobId);
    const usable = files.length;
    if (usable && job.unitCredits === null)
      throw new CreditInvariantError('CREDIT_JOB_PRICE_MISSING', 'Canvas artwork price missing', {
        kind: 'canvas_artwork',
        id: jobId,
      });
    if (usable) await jobLedger.settle(client, { kind: 'canvas_artwork', id: jobId }, usable * job.unitCredits!);
    await client.query(
      `UPDATE design_background_job_directions
       SET status='failed', reason=COALESCE(reason,'PROCESSING_FAILED'), generated_url=NULL
       WHERE job_id=$1 AND status<>'succeeded'`,
      [jobId],
    );
    const status = usable === 4 ? 'succeeded' : usable ? 'partially_succeeded' : 'failed';
    const deliveryStatus = usable === 4 ? 'ready' : usable ? 'incomplete' : 'pending';
    if (!usable) await jobLedger.release(client, { kind: 'canvas_artwork', id: jobId });
    await client.query(
      `UPDATE design_background_jobs
       SET status=$2, delivery_status=$3, usable_count=$4,
           completed_at=CASE WHEN $2<>'failed' THEN now() ELSE NULL END,
           phase=NULL, lease_token=NULL, lease_until=NULL, updated_at=now()
       WHERE id=$1`,
      [jobId, status, deliveryStatus, usable],
    );
    return { status, deliveryStatus, phase: null };
  });
  if (event) await publishGeneration(publish, jobId, event);
}

export async function processCanvasArtworkJob(
  database: pg.Pool,
  jobId: string,
  config: CanvasArtworkConfig,
  storage?: CanvasArtworkStorage,
  publish: PublishCanvasArtworkEvent = async () => {},
  draining?: AbortSignal,
): Promise<void> {
  if (!storage) throw new Error('Canvas artwork storage required');
  const claim = await claimGeneration(database, { kind: 'canvas_artwork', id: jobId });
  if (!claim) return;
  const { lease, deadline } = claim;
  try {
    const job = await loadCanvasArtworkJob(database, jobId);
    const log = logger.child({ jobKind: 'canvas_artwork', jobId, requestId: job.requestId });
    if (deadline.getTime() <= Date.now()) {
      await settleCanvasArtworkJob(database, jobId, lease, publish);
      return;
    }
    await publishGeneration(publish, jobId, { status: 'running' });
    await generateAllDirections({ database, jobId, job, lease, deadline, config, storage, log, publish, draining });
    await refreshGeneration(database, { kind: 'canvas_artwork', id: jobId }, lease, 'credit_settling');
    await settleCanvasArtworkJob(database, jobId, lease, publish);
  } finally {
    await database.query('UPDATE design_background_jobs SET lease_token=NULL, lease_until=NULL WHERE id=$1 AND lease_token=$2', [
      jobId,
      lease,
    ]);
  }
}
