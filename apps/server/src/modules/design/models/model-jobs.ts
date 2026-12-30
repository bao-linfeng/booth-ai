import { createHash } from 'node:crypto';
import { renderResourceStatus } from './resources.js';
import { readSupplements, supplementKinds } from './supplements.js';
import { claimRender, heartbeat, classifyFailure, settleRender, deliveryId, type Publish } from './render-execution.js';
import { artifactOwner, lockDraftRevision, type DraftAccess } from '../records/browser.js';
import { loadPublished } from '../bom-rules/service.js';
import { unsupported } from '../product-systems/registry.js';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import type { Queue } from 'bullmq';
import { DESIGN_RENDER_TASK_NAME } from '../../../infra/queue.js';
import { getDesignSystem } from '../product-systems/index.js';
import type { LayoutSnapshot } from '../product-systems/types.js';
import type { DesignLayout } from '../layouts/types.js';
import type {
  DesignModelJobStatus,
  DesignModelType,
  ModelArtwork,
  RenderConfig,
  RenderLayout,
  RenderResources,
  RenderStorage,
} from './types.js';

const notFound = () => Object.assign(new Error('Design model job not found'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
const unavailable = () =>
  Object.assign(new Error('Blender renderer is not configured'), { statusCode: 503, reason: 'FS62_RENDERER_UNAVAILABLE' });

export async function assertRendererAvailable(config: RenderConfig) {
  if (!config.enabled || (!config.bridgeUrl && (!config.blenderExecutable || !config.assetsDirectory))) throw unavailable();
  if (config.bridgeUrl) {
    try {
      const token = (await readFile(config.bridgeTokenFile, 'utf8')).trim();
      if (token.length < 48) throw new Error('Invalid Blender bridge token');
    } catch {
      throw unavailable();
    }
  }
}

export async function createDesignModelJob(
  pool: pg.Pool,
  userId: string,
  designId: string,
  sourceHash: string,
  rawLayout: LayoutSnapshot,
  modelType: DesignModelType,
  config: RenderConfig,
  artwork: ModelArtwork,
  access?: DraftAccess,
) {
  await assertRendererAvailable(config);
  const artworkEntries = Object.entries(artwork.artworkFiles);
  if (
    artworkEntries.length > 56 ||
    artworkEntries.reduce((size, [face, encoded]) => size + face.length + encoded.length, 0) > 10_000_000 ||
    artworkEntries.some(([face, encoded]) => !/^w\d{1,2}-(front|back)$/.test(face) || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) ||
    Object.entries(artwork.previewFaces).some(([face, label]) => !/^w\d{1,2}-(front|back)$/.test(face) || label.length > 200)
  ) {
    throw Object.assign(new Error('Artwork payload is invalid or too large'), { statusCode: 400, reason: 'REQUEST_ERROR' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (access) await lockDraftRevision(client, designId, userId, access);
    const system = await getDesignSystem(client, designId, userId, true, access ? 'draft' : 'saved');
    const renderer = system.provider.renderer ?? unsupported();
    system.provider.validateLayout?.(rawLayout);
    const layout: RenderLayout = { ...(rawLayout as DesignLayout), structureOnly: modelType === 'structure' };
    const prepared = await renderer.prepare(client, layout, artwork, v => loadPublished(client, system, v));
    const job = await enqueueModel(client, userId, designId, modelType, sourceHash, prepared.layout, prepared.resources, access?.revision);
    await client.query('COMMIT');
    return job;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Callers hold the design lock until both the job and its outbox entry commit.
export async function enqueueModel(
  client: pg.PoolClient,
  userId: string,
  designId: string,
  modelType: DesignModelType,
  sourceHash: string,
  storedLayout: RenderLayout,
  resources: RenderResources,
  revision?: number,
  promotion = false,
) {
  const params = [userId, designId, modelType, sourceHash, JSON.stringify(storedLayout), JSON.stringify(resources)];
  // sourceHash 用于客户端查找，不能替代对实际渲染输入的校验。仅复用 latest 接口会返回的同一条记录。
  const existing = await client.query<{ id: string; status: DesignModelJobStatus; matches: boolean }>(
    `SELECT id, status, layout = $5::jsonb AND ($7 OR render_resources = $6::jsonb) AS matches FROM design_model_jobs
       WHERE user_id = $1 AND design_id = $2 AND model_type = $3 AND source_hash = $4
       ORDER BY created_at DESC, id DESC LIMIT 1`,
    [...params, promotion],
  );
  const latest = existing.rows[0];
  if (promotion && latest && !latest.matches)
    throw Object.assign(new Error('Promotion render inputs changed'), { statusCode: 409, reason: 'DESIGN_PROMOTION_MODEL_INVALID' });
  if (latest?.matches && (promotion || latest.status !== 'failed')) {
    return { id: latest.id, status: latest.status };
  }
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO design_model_jobs(user_id, design_id, model_type, source_hash, layout, render_resources, content_hash,design_revision)
       VALUES($1, $2, $3, $4, $5::jsonb, $6::jsonb, encode(sha256(convert_to($5::jsonb::text, 'UTF8')), 'hex'),$7) RETURNING id`,
    [...params, revision],
  );
  await client.query('INSERT INTO design_model_job_outbox(job_id) VALUES($1)', [rows[0]!.id]);
  return { id: rows[0]!.id, status: 'pending' as const };
}

export async function designModelJobStatus(pool: pg.Pool, userId: string, jobId: string) {
  const { rows } = await pool.query<{ status: DesignModelJobStatus }>('SELECT status FROM design_model_jobs WHERE id=$1 AND user_id=$2', [
    jobId,
    userId,
  ]);
  if (!rows[0]) throw notFound();
  return rows[0];
}

export async function getDesignModelJob(pool: pg.Pool, storage: RenderStorage, id: string, userId?: string, browser?: string) {
  const { rows } = await pool.query<{
    id: string;
    designId: string;
    sourceHash: string;
    status: DesignModelJobStatus;
    modelType: DesignModelType;
    errorCode: string | null;
    errorMessage: string | null;
    modelKey: string | null;
    previewKeys: Record<string, string> | null;
    resources: RenderResources | null;
    createdAt: Date;
    completedAt: Date | null;
  }>(
    `SELECT id, design_id AS "designId", source_hash AS "sourceHash", status, error_code AS "errorCode", error_message AS "errorMessage",
        render_resources AS resources, model_object_key AS "modelKey", preview_object_keys AS "previewKeys", model_type AS "modelType", created_at AS "createdAt", completed_at AS "completedAt"
     FROM design_model_jobs WHERE id = $1 AND ($2::uuid IS NULL OR user_id = $2)`,
    [id, userId ?? null],
  );
  const job = rows[0];
  if (!job || (userId && !(await artifactOwner(pool, job.designId, browser)))) throw notFound();
  return {
    id: job.id,
    designId: job.designId,
    sourceHash: job.sourceHash,
    ...(await renderResourceStatus(pool, job.resources)),
    status: job.status,
    errorCode: job.errorCode,
    errorMessage: job.errorMessage,
    modelUrl: job.modelKey ? await storage.signDownload(job.modelKey, 900) : null,
    modelType: job.modelType,
    previews:
      job.modelType === 'structure'
        ? null
        : job.previewKeys
          ? Object.fromEntries(
              await Promise.all(Object.entries(job.previewKeys).map(async ([view, key]) => [view, await storage.signDownload(key, 900)])),
            )
          : null,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
  };
}

export async function getLatestDesignModelJob(
  pool: pg.Pool,
  storage: RenderStorage,
  designId: string,
  userId: string,
  sourceHash: string,
  modelType: DesignModelType = 'full',
  browser?: string,
) {
  const design = await artifactOwner(pool, designId, browser);
  if (design && design.ownerId !== userId) throw notFound();
  if (!design) return null;
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM design_model_jobs WHERE (design_id=$1 OR design_id=(
         SELECT source_design_id FROM design_records WHERE id=$1 AND status='draft' AND source_type='history'
       )) AND user_id = $2 AND model_type = $3 AND source_hash = $4
       AND NOT (layout ? 'promotionVersion') AND layout->>'ruleVersion' = (
         SELECT max(v.version)::text FROM design_bom_rule_versions v
         JOIN design_records d ON d.product_system_id = v.product_system_id WHERE d.id = $1 AND d.status IN ('saved','draft')
       )
     ORDER BY (design_id=$1) DESC,created_at DESC, id DESC LIMIT 1`,
    [designId, userId, modelType, sourceHash],
  );
  if (!rows[0]) return null;
  return getDesignModelJob(pool, storage, rows[0].id, userId, browser);
}

export async function listAdminDesignModelJobs(
  pool: pg.Pool,
  query: {
    page: number;
    pageSize: number;
    username?: string;
    modelJobId?: string;
    designId?: string;
    modelType?: DesignModelType;
    status?: string;
  },
) {
  const username = query.username?.trim() || null;
  const jobId = query.modelJobId?.trim() || null;
  const designId = query.designId?.trim() || null;
  const status = query.status || null;
  const condition = `WHERE ($1::text IS NULL OR strpos(lower(u.username), lower($1)) > 0)
      AND ($2::text IS NULL OR strpos(lower(j.id::text), lower($2)) > 0)
      AND ($3::text IS NULL OR strpos(lower(j.design_id::text), lower($3)) > 0)
      AND ($4::text IS NULL OR j.status = $4) AND ($5::text IS NULL OR j.model_type = $5)`;
  const [items, count] = await Promise.all([
    pool.query<{
      id: string;
      designId: string;
      modelType: DesignModelType;
      status: DesignModelJobStatus;
      errorCode: string | null;
      createdAt: Date;
      completedAt: Date | null;
      username: string | null;
    }>(
      `SELECT j.id, j.design_id AS "designId", j.model_type AS "modelType", j.status, j.error_code AS "errorCode", j.created_at AS "createdAt",
         j.completed_at AS "completedAt", u.username
       FROM design_model_jobs j JOIN users u ON u.id = j.user_id ${condition}
       ORDER BY j.created_at DESC, j.id DESC LIMIT $6 OFFSET $7`,
      [username, jobId, designId, status, query.modelType ?? null, query.pageSize, (query.page - 1) * query.pageSize],
    ),
    pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM design_model_jobs j JOIN users u ON u.id = j.user_id ${condition}`, [
      username,
      jobId,
      designId,
      status,
      query.modelType ?? null,
    ]),
  ]);
  return { items: items.rows, total: count.rows[0]?.total ?? 0, page: query.page, pageSize: query.pageSize };
}

export async function processDesignModelJob(
  pool: pg.Pool,
  storage: RenderStorage,
  config: RenderConfig,
  id: string,
  publish: Publish,
  version = 0,
) {
  const job = await claimRender(pool, id, version, config);
  if (!job) return;
  const lease = heartbeat(pool, job, config);
  const deadline = AbortSignal.timeout(config.timeoutMs ?? 1200000);
  const signal = AbortSignal.any([deadline, lease.signal]);
  let work: string | undefined;
  const objectKeys: string[] = [];
  let committing = false;
  try {
    await publish(id, 'running');
    work = await mkdtemp(join(tmpdir(), 'design-model-'));
    const system = await getDesignSystem(pool, job.designId, job.userId, false, 'model');
    const execution = { ...config, signal, executionId: job.execution, resume: job.resume };
    await (system.provider.renderer ?? unsupported()).render(pool, storage, execution, job, work, v => loadPublished(pool, system, v));
    // Even when resuming the same Bridge job each lease owns separate S3 objects.
    const prefix = `booth-designs/${job.userId}/fs62-models/${job.designId}/${job.id}/attempts/${job.execution}-${version}`;
    async function upload(filename: string, contentType: string) {
      const key = prefix + '/' + filename;
      const bytes = await readFile(join(work!, filename), { signal });
      signal.throwIfAborted();
      objectKeys.push(key);
      await storage.putBuffer(key, bytes, contentType, signal, createHash('sha256').update(bytes).digest('hex'));
      return key;
    }
    const manifest = job.modelType === 'full' && job.layout.promotionVersion === 2 ? await readSupplements(work, job, signal) : undefined;
    if (manifest) for (const kind of supplementKinds) await upload(kind + '.png', 'image/png');
    const modelKey = await upload(job.modelType === 'structure' ? 'structure.glb' : 'model.glb', 'model/gltf-binary');
    const previews: Record<string, string> = {};
    if (job.modelType === 'full') for (const view of ['front', 'left', 'right']) previews[view] = await upload(view + '.png', 'image/png');
    signal.throwIfAborted();
    // If PostgreSQL drops the response after COMMIT, deleting objects would corrupt the success.
    committing = true;
    const status = await settleRender(
      pool,
      job,
      'succeeded',
      null,
      0,
      false,
      modelKey,
      job.modelType === 'structure' ? null : previews,
      manifest,
    );
    if (status) await publish(id, status);
    else await Promise.allSettled(objectKeys.map(key => storage.deleteObject(key)));
  } catch (error) {
    if (committing) throw error;
    const failure = deadline.aborted ? { code: 'FS62_RENDER_TIMEOUT', retryable: false, restart: false } : classifyFailure(error);
    const busy = failure.code === 'FS62_RENDER_BUSY';
    const delay = config.retryDelayMs ?? 10000;
    const capacityExpired = busy && Number(job.elapsed) >= (config.timeoutMs ?? 1200000);
    const retry = busy ? !capacityExpired : failure.retryable && job.attempt < job.limit;
    const wait = retry ? Math.ceil(delay * (busy ? 1 : Math.min(9, 3 ** (job.attempt - 1))) * (1 + Math.random() * 0.15)) : 0;
    const status = lease.signal.aborted
      ? undefined
      : await settleRender(
          pool,
          job,
          retry ? (busy ? 'busy' : 'retry') : 'failed',
          capacityExpired ? 'FS62_RENDER_CAPACITY_TIMEOUT' : failure.code,
          wait,
          failure.restart || busy || !config.bridgeUrl,
        );
    await Promise.allSettled(objectKeys.map(key => storage.deleteObject(key)));
    if (status) await publish(id, status);
    if (status !== 'queued') throw error;
  } finally {
    lease.stop();
    if (work) await rm(work, { recursive: true, force: true });
  }
}

export async function dispatchDesignModelJobs(pool: pg.Pool, queue: Pick<Queue, 'add'>, publish: Publish) {
  const pending = await pool.query<{ id: string; version: number }>(`
    SELECT j.id,j.dispatch_version AS version FROM design_model_job_outbox o JOIN design_model_jobs j ON j.id=o.job_id
    WHERE o.picked_at IS NULL AND j.status IN ('pending','queued') AND (j.next_retry_at IS NULL OR j.next_retry_at<=now())
    ORDER BY o.created_at LIMIT 5`);
  for (const { id, version } of pending.rows) {
    await queue.add(DESIGN_RENDER_TASK_NAME, { jobId: id, version }, { jobId: deliveryId(id, version), attempts: 1 });
    const result = await pool.query(
      `WITH sent AS (
      UPDATE design_model_jobs SET status='queued',updated_at=now()
      WHERE id=$1 AND dispatch_version=$2 AND status IN ('pending','queued') RETURNING id
    ) UPDATE design_model_job_outbox SET picked_at=now() WHERE job_id IN (SELECT id FROM sent) AND picked_at IS NULL`,
      [id, version],
    );
    if (result.rowCount) await publish(id, 'queued');
  }
  return pending.rowCount ?? 0;
}
export async function attachDraftModels(db: pg.PoolClient, id: string, revision: number, record: { designId: string; revision: number }) {
  await db.query('UPDATE design_model_jobs SET design_id=$2,design_revision=$3 WHERE design_id=$1 AND design_revision=$4', [
    id,
    record.designId,
    record.revision,
    revision,
  ]);
}
