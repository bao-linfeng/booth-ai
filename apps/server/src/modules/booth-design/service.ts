import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { Queue } from 'bullmq';
import sharp from 'sharp';
import type { createStorage } from '../../infra/storage.js';
import { transaction } from '../../infra/database.js';
import { assignedAiModels } from '../../infra/ai/config.js';
import type { Config } from '../../config.js';
import { activeAiModels } from '../../infra/ai/config.js';
import { imageAdapter, downloadGeneratedImage, textAdapter } from '../../infra/ai/protocols.js';
import { ImageGenerationError, normalizeGeneratedImage } from '../../infra/ai/image.js';
import { errorCode, logger } from '../../infra/logger.js';
import { BOOTH_CONCEPT_TASK_NAME } from '../../infra/queue.js';
import { jobLedger, lockCreditJob } from '../generation/credit-jobs.js';
import {
  claimGeneration,
  GenerationInterruptedError,
  lockRunningLease,
  publishGeneration,
  refreshGeneration,
  throwIfDraining,
} from '../generation/execution.js';
import { lockCreditUser } from '../credits/service.js';
import { getActivePromptTemplate } from '../prompts/service.js';
import {
  buildBoothConceptPrompt,
  buildBoothPlanPrompt,
  BOOTH_PLAN_SCHEMA,
  DEFAULT_BOOTH_CONCEPT_BODY,
  DEFAULT_BOOTH_PLAN_BODY,
  type BoothPlanResult,
} from './prompt.js';

type ConceptStorage = Pick<ReturnType<typeof createStorage>, 'putBuffer' | 'deleteObject' | 'signDownload' | 'getBuffer'>;

export async function inferBoothPlan(
  pool: pg.Pool,
  config: Config,
  storage: ConceptStorage,
  userId: string,
  assetIds: string[],
  dimensions: { width: number; depth: number; height: number; storageCorner: string },
  onProgress: (stage: 'loading_images' | 'preparing_model' | 'generating' | 'validating') => void = () => {},
  signal?: AbortSignal,
): Promise<BoothPlanResult> {
  if (assetIds.length < 1 || assetIds.length > 6 || new Set(assetIds).size !== assetIds.length)
    throw Object.assign(new Error('请上传 1 至 6 张参考图'), { statusCode: 400, reason: 'BOOTH_PLAN_IMAGE_INVALID' });
  const assets = await pool.query<{ objectKey: string; mimeType: string; byteSize: number }>(
    'SELECT object_key AS "objectKey", mime_type AS "mimeType", byte_size AS "byteSize" FROM booth_concept_assets WHERE id = ANY($1::uuid[]) AND user_id = $2',
    [assetIds, userId],
  );
  if (assets.rows.length !== assetIds.length)
    throw Object.assign(new Error('参考图不存在或无权访问'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  onProgress('loading_images');
  const imageParts = await Promise.all(
    assets.rows.map(async asset => {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(asset.mimeType) || asset.byteSize > 30 * 1024 * 1024)
        throw Object.assign(new Error('参考图须为 30 MB 内的 JPG、PNG 或 WebP'), {
          statusCode: 400,
          reason: 'BOOTH_PLAN_IMAGE_INVALID',
        });
      let buffer: Buffer;
      try {
        buffer = await storage.getBuffer(asset.objectKey, 30 * 1024 * 1024);
      } catch (error) {
        throw Object.assign(new Error('参考图读取失败'), {
          statusCode: 502,
          reason: 'BOOTH_PLAN_IMAGE_UNAVAILABLE',
          diagnosticCode: errorCode(error),
        });
      }
      let metadata: { format?: string; width?: number; height?: number };
      try {
        metadata = await sharp(buffer, { limitInputPixels: 8_000_000, failOn: 'warning' }).metadata();
      } catch {
        throw Object.assign(new Error('图片无法读取或像素超过 8 MP'), { statusCode: 400, reason: 'BOOTH_PLAN_IMAGE_INVALID' });
      }
      if (!metadata.width || !metadata.height || metadata.width * metadata.height > 8_000_000)
        throw Object.assign(new Error('图片像素超过 8 MP'), { statusCode: 400, reason: 'BOOTH_PLAN_IMAGE_INVALID' });
      let optimized: Buffer;
      try {
        optimized = await sharp(buffer, { limitInputPixels: 8_000_000 })
          .rotate()
          .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 82 })
          .toBuffer();
      } catch {
        throw Object.assign(new Error('参考图处理失败'), { statusCode: 400, reason: 'BOOTH_PLAN_IMAGE_INVALID' });
      }
      return { type: 'image_url' as const, image_url: { url: `data:image/jpeg;base64,${optimized.toString('base64')}` } };
    }),
  );
  onProgress('preparing_model');
  const models = await activeAiModels(pool, 'booth_plan', config.aiModelEncryptionKey);
  const model = models[0];
  if (!model) throw Object.assign(new Error('平面识图模型尚未配置'), { statusCode: 503, reason: 'BOOTH_PLAN_MODEL_UNAVAILABLE' });
  const template = await getActivePromptTemplate(pool, 'booth_plan');
  const prompt = buildBoothPlanPrompt(dimensions, template?.body ?? DEFAULT_BOOTH_PLAN_BODY);
  onProgress('generating');
  let response: string;
  try {
    response = await textAdapter(model).complete(model, {
      messages: [
        { role: 'system', content: `${prompt}\n严格按此 JSON schema 返回：${JSON.stringify(BOOTH_PLAN_SCHEMA)}` },
        { role: 'user', content: [{ type: 'text', text: '请综合这些展台参考图生成一份平面初稿。' }, ...imageParts] },
      ],
      maxTokens: 5000,
      json: true,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(180_000)]) : AbortSignal.timeout(180_000),
    });
  } catch (error) {
    throw Object.assign(new Error('平面识图模型调用失败'), {
      statusCode: 502,
      reason: boothPlanProviderFailureReason(error),
      providerCode: providerFailureCode(error),
      providerStatus: providerStatus(error),
      modelId: model.id,
    });
  }
  onProgress('validating');
  if (response.length > 100_000)
    throw Object.assign(new Error('平面识图结果过长'), { statusCode: 502, reason: 'BOOTH_PLAN_RESPONSE_TOO_LARGE' });
  let result: unknown;
  try {
    result = JSON.parse(response) as unknown;
  } catch {
    throw Object.assign(new Error('模型未返回有效平面数据'), { statusCode: 502, reason: 'BOOTH_PLAN_RESPONSE_NOT_JSON' });
  }
  return validateBoothPlanResult(result);
}

function providerStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object' || !('status' in error)) return undefined;
  const status = error.status;
  return typeof status === 'number' && Number.isInteger(status) ? status : undefined;
}

function providerFailureCode(error: unknown): string {
  if (error && typeof error === 'object' && 'status' in error) return 'UPSTREAM_HTTP_ERROR';
  return errorCode(error);
}

function boothPlanProviderFailureReason(error: unknown): string {
  const status = providerStatus(error);
  if (status === 401 || status === 403) return 'BOOTH_PLAN_PROVIDER_AUTH_FAILED';
  if (status === 429) return 'BOOTH_PLAN_PROVIDER_RATE_LIMITED';
  if (status === 408 || status === 504 || (error instanceof Error && error.name === 'TimeoutError')) return 'BOOTH_PLAN_PROVIDER_TIMEOUT';
  if (status === 400 || status === 404 || status === 413) return 'BOOTH_PLAN_PROVIDER_REQUEST_REJECTED';
  if (status !== undefined && status >= 500) return 'BOOTH_PLAN_PROVIDER_UNAVAILABLE';
  return 'BOOTH_PLAN_PROVIDER_REQUEST_FAILED';
}

export function validateBoothPlanResult(value: unknown): BoothPlanResult {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Object.assign(new Error('模型未返回平面对象'), { statusCode: 502, reason: 'BOOTH_PLAN_RESPONSE_SHAPE_INVALID' });
  const plan = value as Record<string, unknown>;
  for (const key of ['walls', 'fixtures', 'storageRooms']) {
    const maximum = key === 'walls' ? 40 : key === 'fixtures' ? 60 : 5;
    if (!Array.isArray(plan[key]) || plan[key].length > maximum)
      throw Object.assign(new Error(`模型返回的 ${key} 列表无效`), {
        statusCode: 502,
        reason:
          key === 'walls'
            ? 'BOOTH_PLAN_WALLS_INVALID'
            : key === 'fixtures'
              ? 'BOOTH_PLAN_FIXTURES_INVALID'
              : 'BOOTH_PLAN_STORAGE_ROOMS_INVALID',
      });
    for (const item of plan[key]) {
      if (!item || typeof item !== 'object')
        throw Object.assign(new Error('模型返回的平面元素无效'), { statusCode: 502, reason: 'BOOTH_PLAN_LAYOUT_INVALID' });
      const part = item as Record<string, unknown>;
      if (
        typeof part.name !== 'string' ||
        (key === 'walls' &&
          part.lengthMm !== null &&
          (!Number.isInteger(part.lengthMm) || Number(part.lengthMm) < 1 || Number(part.lengthMm) > 24000)) ||
        ['x', 'y', 'width', 'depth'].some(
          field =>
            !Number.isInteger(part[field]) ||
            Number(part[field]) < (field === 'width' || field === 'depth' ? 1 : 0) ||
            Number(part[field]) > 1000,
        ) ||
        Number(part.x) + Number(part.width) > 1000 ||
        Number(part.y) + Number(part.depth) > 1000
      )
        throw Object.assign(new Error(`模型返回的 ${key} 坐标无效`), {
          statusCode: 502,
          reason:
            key === 'walls'
              ? 'BOOTH_PLAN_WALLS_INVALID'
              : key === 'fixtures'
                ? 'BOOTH_PLAN_FIXTURES_INVALID'
                : 'BOOTH_PLAN_STORAGE_ROOMS_INVALID',
        });
    }
  }
  if (typeof plan.summary !== 'string' || plan.summary.length > 500)
    throw Object.assign(new Error('模型返回的平面摘要无效'), { statusCode: 502, reason: 'BOOTH_PLAN_SUMMARY_INVALID' });
  if (!Array.isArray(plan.checks) || plan.checks.length > 60 || plan.checks.some(item => typeof item !== 'string' || item.length > 300))
    throw Object.assign(new Error('模型返回的检查项无效'), { statusCode: 502, reason: 'BOOTH_PLAN_CHECKS_INVALID' });
  if (!['bottom', 'top', 'left', 'right', 'unknown'].includes(String(plan.entrance)))
    throw Object.assign(new Error('模型返回的入口无效'), { statusCode: 502, reason: 'BOOTH_PLAN_ENTRANCE_INVALID' });
  if (!Array.isArray(plan.topStructures) || plan.topStructures.length > 20)
    throw Object.assign(new Error('模型返回的顶部构件列表无效'), { statusCode: 502, reason: 'BOOTH_PLAN_TOP_STRUCTURES_INVALID' });

  const topStructures = plan.topStructures.map(item => {
    if (!item || typeof item !== 'object')
      throw Object.assign(new Error('模型返回的顶部构件字段无效'), { statusCode: 502, reason: 'BOOTH_PLAN_TOP_STRUCTURE_INVALID' });
    const structure = item as Record<string, unknown>;
    const spanMm = structure.spanMm;
    const reachMm = structure.reachMm;
    const offsetMm = structure.offsetMm;
    if (
      typeof structure.name !== 'string' ||
      structure.kind !== 'wall_arch' ||
      !Number.isInteger(structure.hostWall) ||
      Number(structure.hostWall) < 0 ||
      Number(structure.hostWall) >= (plan.walls as unknown[]).length ||
      typeof spanMm !== 'number' ||
      !Number.isFinite(spanMm) ||
      spanMm < 248 ||
      spanMm > 1240 ||
      typeof reachMm !== 'number' ||
      !Number.isFinite(reachMm) ||
      reachMm < 1 ||
      reachMm > 24000 ||
      typeof offsetMm !== 'number' ||
      !Number.isFinite(offsetMm) ||
      offsetMm < 0 ||
      offsetMm > 24000 ||
      !['front', 'back', 'left', 'right', 'unknown'].includes(String(structure.direction))
    )
      throw Object.assign(new Error('模型返回的顶部构件字段无效'), { statusCode: 502, reason: 'BOOTH_PLAN_TOP_STRUCTURE_INVALID' });

    return {
      ...structure,
      spanMm: Math.round(spanMm / 496) <= 1 ? 496 : 992,
      reachMm: Math.min(23808, Math.max(992, Math.round(reachMm / 496) * 496)),
      offsetMm: Math.min(23994, Math.round(offsetMm / 62) * 62),
    };
  });
  return { ...plan, topStructures } as unknown as BoothPlanResult;
}

/** 轻量鉴权：确认任务归属，不加载签名 URL；任务不存在或不属于该用户时抛 404。 */
export async function accessConceptJob(pool: pg.Pool, userId: string, jobId: string): Promise<{ status: string }> {
  const result = await pool.query<{ status: string }>('SELECT status FROM booth_concept_jobs WHERE id = $1 AND user_id = $2', [
    jobId,
    userId,
  ]);
  if (!result.rows[0]) throw Object.assign(new Error('资源不存在'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  return result.rows[0];
}

export async function uploadConceptReference(
  pool: pg.Pool,
  storage: ConceptStorage,
  userId: string,
  file: { buffer: Buffer; originalFilename: string; mimeType: string },
) {
  const mimeTypes = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' } as const;
  const expected = mimeTypes[file.mimeType as keyof typeof mimeTypes];
  if (!file.buffer.length || file.buffer.length > 30 * 1024 * 1024 || !expected)
    throw Object.assign(new Error('参考图须为 30 MB 内的 JPG、PNG 或 WebP'), { statusCode: 400, reason: 'IMAGE_INVALID' });
  let info: { format?: string; width?: number; height?: number };
  let assetSaved = false;
  try {
    const image = sharp(file.buffer, { limitInputPixels: 8_000_000, failOn: 'warning' });
    info = await image.metadata();
    await sharp(file.buffer, { limitInputPixels: 8_000_000, failOn: 'warning' }).rotate().toBuffer();
  } catch {
    throw Object.assign(new Error('图片无法读取或像素超限'), { statusCode: 400, reason: 'IMAGE_INVALID' });
  }
  if (info.format !== expected || !info.width || !info.height || info.width * info.height > 8_000_000)
    throw Object.assign(new Error('图片格式与内容不匹配，或像素超过 8 MP'), { statusCode: 400, reason: 'IMAGE_INVALID' });
  const id = randomUUID();
  const key = `booth-designs/${userId}/concept-input/${id}`;
  await storage.putBuffer(key, file.buffer, file.mimeType);
  try {
    await pool.query(
      `INSERT INTO booth_concept_assets(id, user_id, object_key, filename, mime_type, byte_size, width_px, height_px)
       VALUES($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, userId, key, file.originalFilename.slice(0, 255), file.mimeType, file.buffer.length, info.width, info.height],
    );
    assetSaved = true;
    const previewUrl = await storage.signDownload(key, 300);
    return { assetId: id, previewUrl, width: info.width, height: info.height };
  } catch (error) {
    if (assetSaved) await pool.query('DELETE FROM booth_concept_assets WHERE id = $1 AND user_id = $2', [id, userId]).catch(() => {});
    await storage.deleteObject(key).catch(() => {});
    throw error;
  }
}

export type ConceptInput = {
  area: number;
  height: number;
  round?: number;
  description: string;
  width?: number;
  depth?: number;
  referenceAssetId?: string;
};

export function validateConceptInput(input: ConceptInput) {
  if (!input || typeof input !== 'object')
    throw Object.assign(new Error('需求参数无效'), { statusCode: 400, reason: 'BOOTH_CONCEPT_INPUT_INVALID' });
  if (!Number.isFinite(input.area) || input.area < 1 || input.area > 576)
    throw Object.assign(new Error('展台面积须为 1–576 m²'), { statusCode: 400, reason: 'BOOTH_AREA_INVALID' });
  if (Number(input.area.toFixed(3)) !== input.area)
    throw Object.assign(new Error('展台面积最多保留三位小数'), { statusCode: 400, reason: 'BOOTH_AREA_INVALID' });
  if (!Number.isFinite(input.height) || input.height < 0.511 || input.height > 6)
    throw Object.assign(new Error('限高须为 0.511–6 m'), { statusCode: 400, reason: 'BOOTH_HEIGHT_INVALID' });
  if (input.round !== undefined && input.round !== 0)
    throw Object.assign(new Error('每个需求生成一组三张概念方案'), { statusCode: 400, reason: 'BOOTH_CONCEPT_ROUND_UNAVAILABLE' });
  if (typeof input.description !== 'string' || input.description.length > 300)
    throw Object.assign(new Error('需求描述不能超过 300 字'), { statusCode: 400, reason: 'BOOTH_DESCRIPTION_TOO_LONG' });
  if (!input.description.trim() && !input.referenceAssetId)
    throw Object.assign(new Error('请填写需求描述或上传参考图'), { statusCode: 400, reason: 'BOOTH_CONCEPT_INPUT_REQUIRED' });
  for (const value of [input.width, input.depth])
    if (value !== undefined && (!Number.isFinite(value) || value < 0.992 || value > 24 || Number(value.toFixed(3)) !== value))
      throw Object.assign(new Error('正面宽和进深须为 0.992–24 m，最多三位小数'), { statusCode: 400, reason: 'BOOTH_DIMENSION_INVALID' });
  const inferredDimension =
    input.width !== undefined && input.depth === undefined
      ? input.area / input.width
      : input.depth !== undefined && input.width === undefined
        ? input.area / input.depth
        : undefined;
  if (inferredDimension !== undefined && (inferredDimension < 0.992 || inferredDimension > 24))
    throw Object.assign(new Error('按面积推算的另一边须为 0.992–24 m'), { statusCode: 400, reason: 'BOOTH_DIMENSION_INVALID' });
  if (input.width !== undefined && input.depth !== undefined) {
    const product = input.width * input.depth;
    if (Math.abs(product - input.area) > Math.max(input.area * 0.02, 0.08))
      throw Object.assign(new Error('填写的长宽与展台面积不一致'), { statusCode: 400, reason: 'BOOTH_AREA_DIMENSION_MISMATCH' });
  }
}

function sameConceptInput(left: ConceptInput, right: ConceptInput) {
  return (
    left.area === right.area &&
    left.height === right.height &&
    left.description === right.description &&
    left.width === right.width &&
    left.depth === right.depth &&
    left.referenceAssetId === right.referenceAssetId
  );
}

export async function submitConcept(pool: pg.Pool, userId: string, requestKey: string, input: ConceptInput) {
  validateConceptInput(input);
  const normalizedInput: ConceptInput = { ...input, round: 0 };
  const result = await transaction(pool, async client => {
    await lockCreditUser(client, userId);
    const replay = await client.query<{ id: string; input: ConceptInput }>(
      'SELECT id, input FROM booth_concept_jobs WHERE user_id = $1 AND request_key = $2',
      [userId, requestKey],
    );
    if (replay.rows[0]) {
      if (!sameConceptInput(replay.rows[0].input, normalizedInput))
        throw Object.assign(new Error('请求键已用于不同输入，请重新提交'), { statusCode: 409, reason: 'IDEMPOTENCY_KEY_CONFLICT' });
      return { jobId: replay.rows[0].id, reusedRequest: true };
    }
    const promptTemplate = await getActivePromptTemplate(client, 'booth_concept');
    const promptBody = promptTemplate?.body ?? DEFAULT_BOOTH_CONCEPT_BODY;
    const model = (await assignedAiModels(client, 'booth_concept'))[0];
    if (!model || model.unitCredits === null)
      throw Object.assign(new Error('概念图模型尚未配置'), { statusCode: 503, reason: 'AI_MODEL_UNAVAILABLE' });
    const unitCredits = model.unitCredits;
    const id = randomUUID();
    const asset = input.referenceAssetId
      ? await client.query('SELECT id FROM booth_concept_assets WHERE id = $1 AND user_id = $2', [input.referenceAssetId, userId])
      : null;
    if (input.referenceAssetId && !asset?.rows[0])
      throw Object.assign(new Error('参考图不可用'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO booth_concept_jobs(id, user_id, request_key, input, status, requested_count, unit_credits, model_id, model_revision, prompt_body)
       VALUES ($1, $2, $3, $4, 'pending', 3, $5, $6, $7, $8) ON CONFLICT (user_id, request_key) DO NOTHING RETURNING id`,
      [id, userId, requestKey, JSON.stringify(normalizedInput), unitCredits, model.id, model.revision, promptBody],
    );
    if (inserted.rows[0]) {
      await jobLedger.reserve(client, { kind: 'booth_concept', id }, userId, unitCredits * 3);
      await client.query(
        `INSERT INTO booth_concept_job_directions(job_id, ordinal, status)
         SELECT $1, directions.ordinal, 'pending' FROM generate_series(1, 3) AS directions(ordinal)`,
        [id],
      );
      await client.query('INSERT INTO booth_concept_job_outbox(job_id) VALUES ($1)', [id]);
      return { jobId: id, reusedRequest: false };
    }
    throw new Error('Concept job insert conflict without a visible replay');
  });
  return result;
}

type ConceptStorageIO = Pick<ReturnType<typeof createStorage>, 'putBuffer' | 'deleteObject' | 'signDownload' | 'getBuffer'>;
type ConceptRunConfig = Pick<Config, 'aiModelEncryptionKey'>;
type ConceptJob = {
  id: string;
  userId: string;
  input: ConceptInput;
  modelId: string;
  modelRevision: number;
  unitCredits: number;
  status: string;
  promptBody: string | null;
};
type Attempt = { id: string; ordinal: number; status: string; modelId: string; revision: number; providerResultUrl: string | null };

async function markAttempt(database: pg.Pool, jobId: string, lease: string, ordinal: number, modelId: string, revision: number) {
  const id = randomUUID();
  await transaction(database, async client => {
    await lockRunningLease(client, { kind: 'booth_concept', id: jobId }, lease);
    await client.query(
      "INSERT INTO booth_concept_job_provider_attempts(id,job_id,ordinal,model_id,revision,status) VALUES($1,$2,$3,$4,$5,'submitting')",
      [id, jobId, ordinal, modelId, revision],
    );
  });
  return id;
}

async function saveConceptResult(
  database: pg.Pool,
  storage: ConceptStorageIO,
  job: ConceptJob,
  lease: string,
  ordinal: number,
  bytes: Buffer,
) {
  const image = await normalizeGeneratedImage(bytes);
  const assetId = randomUUID();
  const key = `booth-designs/${job.userId}/concept-results/${job.id}/${ordinal}.png`;
  await storage.putBuffer(key, image.bytes, 'image/png');
  await transaction(database, async client => {
    await lockRunningLease(client, { kind: 'booth_concept', id: job.id }, lease);
    await client.query(
      `INSERT INTO booth_concept_assets(id,user_id,object_key,filename,mime_type,byte_size,width_px,height_px)
       VALUES($1,$2,$3,$4,'image/png',$5,$6,$7)`,
      [assetId, job.userId, key, `概念方案 ${ordinal}.png`, image.bytes.length, image.width, image.height],
    );
    await client.query(
      `INSERT INTO booth_concept_job_results(job_id,ordinal,asset_id,object_key,width,height)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(job_id,ordinal) DO NOTHING`,
      [job.id, ordinal, assetId, key, image.width, image.height],
    );
    await client.query(
      'UPDATE booth_concept_jobs SET usable_count = GREATEST(usable_count,$2), phase = $3, updated_at = now() WHERE id = $1',
      [job.id, ordinal, 'result_persisted'],
    );
  });
}

type ConceptDirection = {
  ordinal: number;
  status: 'pending' | 'submitting' | 'generated' | 'succeeded' | 'failed';
  generatedUrl: string | null;
  reason: string | null;
  providerRequestId: string | null;
};

async function updateConceptDirection(
  database: pg.Pool,
  jobId: string,
  lease: string,
  ordinal: number,
  status: ConceptDirection['status'],
  generatedUrl: string | null = null,
  reason: string | null = null,
  providerRequestId: string | null = null,
  publish: (id: string, event: unknown) => Promise<void> = async () => {},
) {
  await transaction(database, async client => {
    await lockRunningLease(client, { kind: 'booth_concept', id: jobId }, lease);
    await client.query(
      `UPDATE booth_concept_job_directions
       SET status = $3, generated_url = $4, reason = $5,
           provider_request_id = COALESCE($6, provider_request_id), updated_at = now()
       WHERE job_id = $1 AND ordinal = $2`,
      [jobId, ordinal, status, generatedUrl, reason, providerRequestId],
    );
  });
  await publishGeneration(publish, jobId, { type: 'direction_updated', direction: { index: ordinal - 1, status, reason: reason ?? null } });
}

export async function settleConceptJob(
  pool: pg.Pool,
  jobId: string,
  lease?: string,
  publish: (id: string, event: unknown) => Promise<void> = async () => {},
) {
  const event = await transaction(pool, async client => {
    const job = await lockCreditJob(client, { kind: 'booth_concept', id: jobId });
    if (!job || ['succeeded', 'partially_succeeded', 'failed'].includes(job.status)) return;
    if (lease ? job.leaseToken !== lease : job.leaseUntil && new Date(job.leaseUntil).getTime() > Date.now())
      throw new ImageGenerationError('GENERATION_LEASE_BUSY', true);
    const results = await client.query('SELECT ordinal FROM booth_concept_job_results WHERE job_id = $1 ORDER BY ordinal', [jobId]);
    const count = results.rows.length;
    await client.query(
      `UPDATE booth_concept_job_directions SET status = 'failed', reason = COALESCE(reason, 'PROCESSING_FAILED'),
       generated_url = NULL, updated_at = now() WHERE job_id = $1 AND status <> 'succeeded'`,
      [jobId],
    );
    await jobLedger.settle(client, { kind: 'booth_concept', id: jobId }, count * (job.unitCredits ?? 0));
    const status = count === 3 ? 'succeeded' : count ? 'partially_succeeded' : 'failed';
    await client.query(
      'UPDATE booth_concept_jobs SET status = $2, usable_count = $3, phase = NULL, lease_token = NULL, lease_until = NULL, completed_at = now(), updated_at = now() WHERE id = $1',
      [jobId, status, count],
    );
    return { type: 'settled' as const, status, results: results.rows };
  });
  if (event) await publishGeneration(publish, jobId, event);
}

export async function processConceptJob(
  database: pg.Pool,
  jobId: string,
  config: ConceptRunConfig,
  storage: ConceptStorageIO,
  publish: (id: string, event: unknown) => Promise<void>,
  draining?: AbortSignal,
) {
  const claim = await claimGeneration(database, { kind: 'booth_concept', id: jobId });
  if (!claim) return;
  const { lease, deadline } = claim;
  try {
    const job = (
      await database.query<ConceptJob>(
        `SELECT id,user_id AS "userId",input,model_id AS "modelId",model_revision AS "modelRevision",unit_credits AS "unitCredits",status,prompt_body AS "promptBody"
       FROM booth_concept_jobs WHERE id = $1`,
        [jobId],
      )
    ).rows[0];
    if (!job) throw new Error('Concept job not found');
    const log = logger.child({ jobKind: 'booth_concept', jobId });
    await publishGeneration(publish, jobId, { type: 'status_changed', status: 'running' });
    const model = (await activeAiModels(database, 'booth_concept', config.aiModelEncryptionKey)).find(
      item => item.id === job.modelId && item.revision === job.modelRevision,
    );
    if (!model) throw new ImageGenerationError('MODEL_REVISION_UNAVAILABLE');
    const adapter = imageAdapter(model);
    let reference: Buffer | undefined;
    if (job.input.referenceAssetId) {
      const source = (
        await database.query<{ objectKey: string }>(
          'SELECT object_key AS "objectKey" FROM booth_concept_assets WHERE id = $1 AND user_id = $2',
          [job.input.referenceAssetId, job.userId],
        )
      ).rows[0];
      if (!source) throw new ImageGenerationError('SOURCE_ASSET_UNAVAILABLE');
      reference = await storage.getBuffer(source.objectKey, 30 * 1024 * 1024);
    }
    const persisted = await database.query<{ ordinal: number }>('SELECT ordinal FROM booth_concept_job_results WHERE job_id = $1', [jobId]);
    const existing = new Set(persisted.rows.map(row => row.ordinal));
    const attempts = (
      await database.query<Attempt>(
        'SELECT id,ordinal,status,model_id AS "modelId",revision,provider_result_url AS "providerResultUrl" FROM booth_concept_job_provider_attempts WHERE job_id = $1 ORDER BY created_at,id',
        [jobId],
      )
    ).rows;
    const directions = (
      await database.query<ConceptDirection>(
        'SELECT ordinal,status,generated_url AS "generatedUrl",reason,provider_request_id AS "providerRequestId" FROM booth_concept_job_directions WHERE job_id = $1 ORDER BY ordinal',
        [jobId],
      )
    ).rows;
    for (const attempt of attempts.filter(item => item.status === 'result_received' && item.providerResultUrl)) {
      if (existing.has(attempt.ordinal)) {
        await database.query("UPDATE booth_concept_job_provider_attempts SET status = 'succeeded', updated_at = now() WHERE id = $1", [
          attempt.id,
        ]);
        await updateConceptDirection(database, jobId, lease, attempt.ordinal, 'succeeded', null, null, null, publish);
        continue;
      }
      await updateConceptDirection(database, jobId, lease, attempt.ordinal, 'generated', attempt.providerResultUrl!, null, null, publish);
      let bytes: Buffer;
      try {
        bytes = await downloadGeneratedImage(attempt.providerResultUrl!, deadline);
      } catch (error) {
        if (error instanceof ImageGenerationError && error.retryable) throw error;
        const reason = error instanceof ImageGenerationError ? error.code : 'IMAGE_DOWNLOAD_UNAVAILABLE';
        await database.query('UPDATE booth_concept_job_provider_attempts SET status = $2, reason = $3, updated_at = now() WHERE id = $1', [
          attempt.id,
          'failed',
          reason,
        ]);
        await updateConceptDirection(database, jobId, lease, attempt.ordinal, 'failed', null, reason, null, publish);
        continue;
      }
      await saveConceptResult(database, storage, job, lease, attempt.ordinal, bytes);
      await database.query("UPDATE booth_concept_job_provider_attempts SET status = 'succeeded', updated_at = now() WHERE id = $1", [
        attempt.id,
      ]);
      await updateConceptDirection(database, jobId, lease, attempt.ordinal, 'succeeded', null, null, null, publish);
      existing.add(attempt.ordinal);
    }
    const pendingOrdinals = [1, 2, 3].filter(o => !existing.has(o));
    const errors: unknown[] = [];
    for (const ordinal of pendingOrdinals) {
      const direction = directions.find(item => item.ordinal === ordinal);
      if (direction?.status === 'succeeded' || direction?.status === 'failed') continue;
      const priorAttempts = attempts.filter(attempt => attempt.ordinal === ordinal).length;
      if (priorAttempts >= 3) continue;
      if (attempts.some(attempt => attempt.ordinal === ordinal && (attempt.status === 'unknown' || attempt.status === 'submitting'))) {
        await database.query(
          "UPDATE booth_concept_job_provider_attempts SET status = 'unknown', reason = 'PROVIDER_OUTCOME_UNKNOWN', updated_at = now() WHERE job_id = $1 AND ordinal = $2 AND status = 'submitting'",
          [jobId, ordinal],
        );
        await updateConceptDirection(database, jobId, lease, ordinal, 'failed', null, 'PROVIDER_OUTCOME_UNKNOWN', undefined, publish);
        continue;
      }
      try {
        for (let attemptNumber = priorAttempts; attemptNumber < 3; attemptNumber++) {
          throwIfDraining(draining);
          await refreshGeneration(database, { kind: 'booth_concept', id: jobId }, lease, 'provider_submitting');
          const attemptId = await markAttempt(database, jobId, lease, ordinal, model.id, model.revision);
          await updateConceptDirection(database, jobId, lease, ordinal, 'submitting', null, null, null, publish);
          let urls: string[];
          let providerRequestId: string | undefined;
          try {
            urls = await adapter.edit(model, {
              ...(reference ? { reference } : {}),
              prompt: buildBoothConceptPrompt(job.input, ordinal - 1, job.promptBody ?? DEFAULT_BOOTH_CONCEPT_BODY),
              count: 1,
              deadline,
              onProviderRequest: async id => {
                providerRequestId = id;
                await database.query('UPDATE booth_concept_job_provider_attempts SET provider_request_id = $2 WHERE id = $1', [
                  attemptId,
                  id,
                ]);
                await database.query(
                  'UPDATE booth_concept_job_directions SET provider_request_id = $3, updated_at = now() WHERE job_id = $1 AND ordinal = $2',
                  [jobId, ordinal, id],
                );
              },
            });
            if (!urls.length) throw new ImageGenerationError('PROVIDER_NO_IMAGE');
            await database.query(
              "UPDATE booth_concept_job_provider_attempts SET status = 'result_received', provider_result_url = $2, updated_at = now() WHERE id = $1",
              [attemptId, urls[0]],
            );
            await updateConceptDirection(database, jobId, lease, ordinal, 'generated', urls[0]!, null, providerRequestId ?? null, publish);
          } catch (error) {
            if (error instanceof GenerationInterruptedError) throw error;
            const failure = error instanceof ImageGenerationError ? error : undefined;
            if (!failure) throw error;
            await database.query(
              'UPDATE booth_concept_job_provider_attempts SET status = $2, reason = $3, updated_at = now() WHERE id = $1',
              [attemptId, failure.outcomeUnknown ? 'unknown' : 'failed', failure.code],
            );
            await updateConceptDirection(
              database,
              jobId,
              lease,
              ordinal,
              failure.retryable && !failure.outcomeUnknown && attemptNumber < 2 ? 'pending' : 'failed',
              null,
              failure.code,
              providerRequestId ?? null,
              publish,
            );
            log.warn({ ordinal, code: failure.code }, 'Booth concept image generation failed');
            if (failure.outcomeUnknown) break;
            if (!failure.retryable || attemptNumber === 2) break;
            continue;
          }
          let bytes: Buffer;
          try {
            bytes = await downloadGeneratedImage(urls[0]!, deadline);
          } catch (error) {
            if (error instanceof ImageGenerationError && error.retryable) throw error;
            const reason = error instanceof ImageGenerationError ? error.code : 'IMAGE_DOWNLOAD_UNAVAILABLE';
            await database.query(
              'UPDATE booth_concept_job_provider_attempts SET status = $2, reason = $3, updated_at = now() WHERE id = $1',
              [attemptId, 'failed', reason],
            );
            await updateConceptDirection(database, jobId, lease, ordinal, 'failed', null, reason, providerRequestId ?? null, publish);
            break;
          }
          await saveConceptResult(database, storage, job, lease, ordinal, bytes);
          await database.query("UPDATE booth_concept_job_provider_attempts SET status = 'succeeded', updated_at = now() WHERE id = $1", [
            attemptId,
          ]);
          await updateConceptDirection(database, jobId, lease, ordinal, 'succeeded', null, null, null, publish);
          break;
        }
      } catch (error) {
        errors.push(error);
        break;
      }
    }
    if (errors.length) throw errors[0];
    await refreshGeneration(database, { kind: 'booth_concept', id: jobId }, lease, 'credit_settling');
    await settleConceptJob(database, jobId, lease, publish);
  } finally {
    await database.query('UPDATE booth_concept_jobs SET lease_token = NULL, lease_until = NULL WHERE id = $1 AND lease_token = $2', [
      jobId,
      lease,
    ]);
  }
}

type ConceptViewRow = {
  id: string;
  input: ConceptInput;
  selectedRound: number | null;
  selectedIndex: number | null;
  selectedAssetId: string | null;
  status: string;
  createdAt: Date;
  completedAt: Date | null;
};

type ConceptView = {
  jobId: string;
  status: 'pending' | 'queued' | 'running' | 'settling' | 'succeeded' | 'partially_succeeded' | 'failed';
  mode: 'generated';
  input: ConceptInput;
  directions: {
    index: number;
    status: ConceptDirection['status'];
    reason: string | null;
    imageUrl: string | null;
    theme: string | null;
  }[];
  results: { index: number; imageUrl: string; theme: string }[];
  selected: { round: number; index: number } | null;
  selectedAssetId: string | null;
  createdAt: Date;
  completedAt: Date | null;
};

async function conceptJobView(pool: pg.Pool, storage: ConceptStorageIO, job: ConceptViewRow): Promise<ConceptView> {
  const results = await pool.query<{ ordinal: number; objectKey: string; theme: string }>(
    `SELECT r.ordinal, r.object_key AS "objectKey", a.filename AS theme
     FROM booth_concept_job_results r JOIN booth_concept_assets a ON a.id = r.asset_id
     WHERE r.job_id = $1 ORDER BY r.ordinal`,
    [job.id],
  );
  const directions = await pool.query<ConceptDirection>(
    'SELECT ordinal,status,generated_url AS "generatedUrl",reason,provider_request_id AS "providerRequestId" FROM booth_concept_job_directions WHERE job_id = $1 ORDER BY ordinal',
    [job.id],
  );
  const resultByOrdinal = new Map(results.rows.map(result => [result.ordinal, result]));
  return {
    jobId: job.id,
    status: job.status as ConceptView['status'],
    mode: 'generated' as const,
    input: job.input,
    directions: await Promise.all(
      directions.rows.map(async direction => {
        const result = resultByOrdinal.get(direction.ordinal);
        return {
          index: direction.ordinal - 1,
          status: direction.status,
          reason: direction.reason,
          imageUrl: result ? await storage.signDownload(result.objectKey, 900) : null,
          theme: result ? result.theme.replace(/\.png$/i, '') : null,
        };
      }),
    ),
    results: await Promise.all(
      results.rows.map(async result => ({
        index: result.ordinal - 1,
        imageUrl: await storage.signDownload(result.objectKey, 900),
        theme: result.theme.replace(/\.png$/i, ''),
      })),
    ),
    selected: job.selectedRound === null || job.selectedIndex === null ? null : { round: job.selectedRound, index: job.selectedIndex },
    selectedAssetId: job.selectedAssetId,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
  };
}

export async function getConceptJob(pool: pg.Pool, storage: ConceptStorageIO, userId: string, jobId: string) {
  const job = (
    await pool.query<ConceptViewRow>(
      `SELECT id, input, selected_round AS "selectedRound", selected_index AS "selectedIndex", selected_asset_id AS "selectedAssetId",
        status, created_at AS "createdAt", completed_at AS "completedAt"
     FROM booth_concept_jobs WHERE id = $1 AND user_id = $2`,
      [jobId, userId],
    )
  ).rows[0];
  if (!job) throw Object.assign(new Error('资源不存在'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  return conceptJobView(pool, storage, job);
}

export async function selectConceptResult(pool: pg.Pool, userId: string, jobId: string, round: number, index: number) {
  if (!Number.isSafeInteger(round) || round !== 0 || !Number.isSafeInteger(index) || index < 0 || index > 2)
    throw Object.assign(new Error('概念方案索引无效'), { statusCode: 400, reason: 'BOOTH_CONCEPT_SELECTION_INVALID' });
  const updated = await pool.query(
    `UPDATE booth_concept_jobs j SET selected_round = $3, selected_index = $4, selected_asset_id = r.asset_id, updated_at = now()
     FROM booth_concept_job_results r WHERE j.id = $1 AND j.user_id = $2 AND j.status IN ('succeeded','partially_succeeded')
       AND r.job_id = j.id AND r.ordinal = $4 + 1 RETURNING j.id`,
    [jobId, userId, round, index],
  );
  if (!updated.rows[0]) throw Object.assign(new Error('资源不存在'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  return { jobId, round, index, nextStep: 'client_booth_plan' as const };
}

export async function createConceptHandoff(pool: pg.Pool, userId: string, jobId: string, index: number) {
  if (!Number.isSafeInteger(index) || index < 0 || index > 2)
    throw Object.assign(new Error('概念方案索引无效'), { statusCode: 400, reason: 'BOOTH_CONCEPT_SELECTION_INVALID' });
  const job = (
    await pool.query<{ area: number; height: number; width: number | null; depth: number | null; assetId: string }>(
      `SELECT (j.input->>'area')::float8 AS area, COALESCE((j.input->>'height')::float8, 2.5) AS height,
        NULLIF(j.input->>'width','')::float8 AS width, NULLIF(j.input->>'depth','')::float8 AS depth, r.asset_id AS "assetId"
      FROM booth_concept_jobs j JOIN booth_concept_job_results r ON r.job_id=j.id
       WHERE j.id=$1 AND j.user_id=$2 AND j.status IN ('succeeded','partially_succeeded')
         AND j.selected_round=0 AND j.selected_index=$3 AND r.ordinal=$3+1`,
      [jobId, userId, index],
    )
  ).rows[0];
  if (!job) throw Object.assign(new Error('概念图片不可用，请重新选择'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  const width = job.width ?? (job.depth ? job.area / job.depth : Math.min(24, job.area / 0.992, Math.max(0.992, Math.sqrt(job.area * 2))));
  const depth = job.depth ?? (job.width ? job.area / job.width : job.area / width);
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  await pool.query(
    `INSERT INTO booth_concept_handoffs(token_hash,user_id,job_id,asset_id,width,depth,height,expires_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '5 minutes')`,
    [tokenHash, userId, jobId, job.assetId, Number(width.toFixed(3)), Number(depth.toFixed(3)), job.height],
  );
  return { ticket: token, expiresInSeconds: 300 };
}

export async function redeemConceptHandoff(pool: pg.Pool, storage: ConceptStorageIO, token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token))
    throw Object.assign(new Error('交接链接无效或已过期'), { statusCode: 400, reason: 'BOOTH_HANDOFF_INVALID' });
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const handoff = (
    await pool.query<{
      assetId: string;
      objectKey: string;
      width: string;
      depth: string;
      height: string;
    }>(
      `SELECT h.asset_id AS "assetId",a.object_key AS "objectKey",h.width::text,h.depth::text,h.height::text
     FROM booth_concept_handoffs h JOIN booth_concept_assets a ON a.id=h.asset_id
     WHERE h.token_hash=$1 AND h.used_at IS NULL AND h.expires_at>now()`,
      [tokenHash],
    )
  ).rows[0];
  if (!handoff) throw Object.assign(new Error('交接链接无效、已使用或已过期'), { statusCode: 410, reason: 'BOOTH_HANDOFF_INVALID' });
  const image = await storage.getBuffer(handoff.objectKey, 30 * 1024 * 1024);
  const claimed = await pool.query(
    'UPDATE booth_concept_handoffs SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() RETURNING token_hash',
    [tokenHash],
  );
  if (!claimed.rowCount) throw Object.assign(new Error('交接链接已使用或已过期'), { statusCode: 410, reason: 'BOOTH_HANDOFF_INVALID' });
  return {
    image: image.toString('base64'),
    mimeType: 'image/png' as const,
    width: Number(handoff.width),
    depth: Number(handoff.depth),
    height: Number(handoff.height),
  };
}

export async function listConceptJobs(pool: pg.Pool, storage: ConceptStorageIO, userId: string) {
  const rows = await pool.query<ConceptViewRow>(
    `SELECT id, input, selected_round AS "selectedRound", selected_index AS "selectedIndex", selected_asset_id AS "selectedAssetId",
       status, created_at AS "createdAt", completed_at AS "completedAt"
     FROM booth_concept_jobs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30`,
    [userId],
  );
  return Promise.all(rows.rows.map(job => conceptJobView(pool, storage, job)));
}

export async function dispatchConceptOutbox(
  database: pg.Pool,
  queue: Pick<Queue, 'add'>,
  publish: (id: string, event: unknown) => Promise<void> = async () => {},
) {
  const queued = await transaction(database, async client => {
    const pending = await client.query<{ jobId: string; status: string }>(
      `SELECT o.job_id AS "jobId", j.status FROM booth_concept_job_outbox o
       JOIN booth_concept_jobs j ON j.id = o.job_id WHERE o.picked_at IS NULL
       ORDER BY o.created_at LIMIT 10 FOR UPDATE OF j,o SKIP LOCKED`,
    );
    const ids: string[] = [];
    for (const { jobId, status } of pending.rows) {
      if (status === 'pending' || status === 'queued') {
        await queue.add(BOOTH_CONCEPT_TASK_NAME, { jobId }, { jobId, attempts: 3, backoff: { type: 'exponential', delay: 2000 } });
        ids.push(jobId);
        await client.query("UPDATE booth_concept_jobs SET status = 'queued', updated_at = now() WHERE id = $1 AND status = 'pending'", [
          jobId,
        ]);
      }
      await client.query('UPDATE booth_concept_job_outbox SET picked_at = now() WHERE job_id = $1', [jobId]);
    }
    return ids;
  });
  for (const jobId of queued) await publishGeneration(publish, jobId, { type: 'status_changed', status: 'queued' });
  return queued.length;
}

export async function recoverConceptJobs(
  database: pg.Pool,
  queue: Pick<Queue, 'add' | 'getJob'>,
  publish: (id: string, event: unknown) => Promise<void> = async () => {},
) {
  const candidates = await database.query<{ id: string; status: string; expired: boolean }>(
    `SELECT id, status,
       status IN ('running','settling') AND COALESCE(execution_deadline, updated_at + interval '30 minutes') <= now() AS expired
     FROM booth_concept_jobs WHERE status IN ('pending','queued','running','settling')
       AND (lease_until IS NULL OR lease_until < now())
       AND (updated_at < now() - interval '15 minutes' OR (status IN ('running','settling') AND execution_deadline <= now()))
     ORDER BY updated_at,id LIMIT 100`,
  );
  const report = { enqueued: 0, retried: 0, settled: 0, errors: [] as { id: string; code: string }[] };
  for (const candidate of candidates.rows) {
    try {
      const existing = candidate.expired ? undefined : await queue.getJob(candidate.id);
      const state = existing ? await existing.getState() : undefined;
      if (candidate.expired) {
        await settleConceptJob(database, candidate.id, undefined, publish);
        report.settled++;
      } else if (state === 'failed') {
        if (existing!.attemptsMade < (existing!.opts.attempts ?? 1)) {
          await existing!.retry('failed');
          report.retried++;
        } else {
          await settleConceptJob(database, candidate.id, undefined, publish);
          report.settled++;
        }
      } else if (existing && state === 'completed') {
        await existing.retry('completed');
        report.retried++;
      } else if (!existing) {
        await queue.add(
          BOOTH_CONCEPT_TASK_NAME,
          { jobId: candidate.id },
          { jobId: candidate.id, attempts: 3, backoff: { type: 'exponential', delay: 2000 } },
        );
        report.enqueued++;
      }
    } catch (error) {
      report.errors.push({ id: candidate.id, code: error instanceof Error && 'code' in error ? String(error.code) : 'RECOVERY_FAILED' });
    }
  }
  return report;
}

export async function getAdminConceptJobDetail(pool: pg.Pool, storage: ConceptStorageIO, jobId: string) {
  const job = (
    await pool.query<ConceptViewRow>(
      `SELECT id, input, selected_round AS "selectedRound", selected_index AS "selectedIndex", selected_asset_id AS "selectedAssetId",
         status, created_at AS "createdAt", completed_at AS "completedAt"
       FROM booth_concept_jobs WHERE id = $1`,
      [jobId],
    )
  ).rows[0];
  if (!job) throw Object.assign(new Error('资源不存在'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  return conceptJobView(pool, storage, job);
}

export async function listAdminConceptJobs(pool: pg.Pool, limit: number) {
  const rows = await pool.query<{
    jobId: string;
    userId: string;
    username: string | null;
    nickname: string | null;
    status: string;
    requestedCount: number;
    usableCount: number;
    unitCredits: number | null;
    selectedAssetId: string | null;
    creditIssue: string | null;
    input: { area: number; height: number; hasDescription: boolean; hasReference: boolean };
    createdAt: Date;
  }>(
    `SELECT j.id AS "jobId", j.user_id AS "userId", u.username AS "username", u.nickname AS "nickname", j.status,
        j.requested_count AS "requestedCount", j.usable_count AS "usableCount",
        j.unit_credits AS "unitCredits", j.selected_asset_id AS "selectedAssetId", j.credit_issue AS "creditIssue",
       jsonb_build_object('area', j.input->'area', 'height', j.input->'height',
         'hasDescription', length(COALESCE(j.input->>'description', '')) > 0, 'hasReference', j.input ? 'referenceAssetId') AS input,
       j.created_at AS "createdAt"
     FROM booth_concept_jobs j LEFT JOIN users u ON u.id = j.user_id
     ORDER BY j.created_at DESC LIMIT $1`,
    [limit],
  );
  return rows.rows;
}
