import type pg from 'pg';
import sharp from 'sharp';
import type { createStorage } from '../../../infra/storage.js';
import type { Config } from '../../../config.js';
import { activeAiModels } from '../../../infra/ai/config.js';
import { textAdapter } from '../../../infra/ai/protocols.js';
import { errorCode } from '../../../infra/logger.js';
import { getActivePromptTemplate } from '../../prompts/service.js';
import { buildBoothPlanPrompt, BOOTH_PLAN_SCHEMA, DEFAULT_BOOTH_PLAN_BODY, type BoothPlanResult } from '../concepts/prompt.js';

export async function inferBoothPlan(
  pool: pg.Pool,
  config: Config,
  storage: Pick<ReturnType<typeof createStorage>, 'getBuffer'>,
  userId: string,
  assetIds: string[],
  dimensions: { width: number; depth: number; height: number; storageCorner: string },
  onProgress: (stage: 'loading_images' | 'preparing_model' | 'generating' | 'validating') => void | Promise<void> = () => {},
  signal?: AbortSignal,
): Promise<BoothPlanResult> {
  if (assetIds.length < 1 || assetIds.length > 6 || new Set(assetIds).size !== assetIds.length)
    throw Object.assign(new Error('请上传 1 至 6 张参考图'), { statusCode: 400, reason: 'BOOTH_PLAN_IMAGE_INVALID' });
  const assets = await pool.query<{ objectKey: string; mimeType: string; byteSize: number }>(
    `SELECT object_key AS "objectKey", mime_type AS "mimeType", byte_size AS "byteSize"
     FROM design_concept_assets WHERE id = ANY($1::uuid[]) AND user_id = $2 ORDER BY array_position($1::uuid[],id)`,
    [assetIds, userId],
  );
  if (assets.rows.length !== assetIds.length)
    throw Object.assign(new Error('参考图不存在或无权访问'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  await onProgress('loading_images');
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
  await onProgress('preparing_model');
  const models = await activeAiModels(pool, 'design_layout', config.aiModelEncryptionKey);
  const model = models[0];
  if (!model) throw Object.assign(new Error('平面识图模型尚未配置'), { statusCode: 503, reason: 'BOOTH_PLAN_MODEL_UNAVAILABLE' });
  const template = await getActivePromptTemplate(pool, 'design_layout');
  const prompt = buildBoothPlanPrompt(dimensions, template?.body ?? DEFAULT_BOOTH_PLAN_BODY);
  await onProgress('generating');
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
  await onProgress('validating');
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
