import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { createStorage } from '../../../infra/storage.js';
import { calculateFs62Bom, type Fs62Layout } from '../../../modules/booth-design/bom.js';
import { getFs62BomRules } from '../../../modules/booth-design/bom-rules.js';
import { getFs62BomVersion, saveFs62Bom } from '../../../modules/booth-design/bom-versions.js';
import { getLatestFs62Rendering, saveFs62Rendering } from '../../../modules/booth-design/renderings.js';
import { FS62_XLSX, fs62BomWorkbook } from '../../../modules/booth-design/bom-workbook.js';
import { clientUserId } from '../../authentication.js';
import { readUploadedFile } from '../../uploads.js';
import {
  fs62BomDraftExportBody,
  fs62BomPreviewBody,
  fs62BomSaveBody,
  fs62BomSavedSchema,
  fs62BomSchema,
  fs62RenderingQuery,
  fs62RenderingSchema,
  fs62RenderingLatestSchema,
  fs62VersionParams,
  fs62ModelJobBody,
  fs62ModelJobCreatedSchema,
  fs62ModelJobSchema,
  fs62ModelJobLatestQuery,
  fs62ModelJobLatestSchema,
  fs62FixtureModelsSchema,
  fs62FixtureModelParams,
} from '../../fs62-bom-schema.js';
import { rateLimit } from '../../rate-limits.js';
import { fileResponse, successResponse } from '../../schemas.js';
import type { TypeProvider } from '../../type-provider.js';
import type { Config } from '../../../config.js';
import { createFs62ModelJob, getFs62ModelJob, getLatestFs62ModelJob } from '../../../modules/booth-design/model-jobs.js';
import { listEnabledFixtureModels } from '../../../modules/fixture-models/service.js';

type FixtureModel = {
  id: string;
  kind: 'counter' | 'display' | 'meeting' | 'other';
  name: string;
  width: number;
  depth: number;
  height: number;
  group?: string;
  publisher?: string;
  license?: string;
  sku?: string;
  thumbnail?: string;
};

const FIXTURE_KINDS: readonly string[] = ['counter', 'display', 'meeting', 'other'];
const CATALOG_GROUPS = ['通用展具', '公司展具'] as const;

async function readLocalFixtureModels(assetsDirectory: string): Promise<FixtureModel[]> {
  const catalogRoot = join(assetsDirectory, '03_Blender产品库');
  const result: FixtureModel[] = [];
  const seen = new Set<string>();
  for (const group of CATALOG_GROUPS) {
    let entries: unknown;
    try {
      const text = await readFile(join(catalogRoot, group, '展具目录.json'), 'utf8');
      entries = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    } catch {
      continue;
    }
    if (!Array.isArray(entries)) continue;
    for (const item of entries) {
      if (!item || typeof item !== 'object') continue;
      const raw = item as Record<string, unknown>;
      const { id, kind, name, width, depth, height, publisher, license, sku } = raw;
      if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(id) || seen.has(id)) continue;
      if (!FIXTURE_KINDS.includes(kind as string)) continue;
      if (typeof name !== 'string') continue;
      if (!Number.isInteger(width) || !Number.isInteger(depth) || !Number.isInteger(height)) continue;
      if ((width as number) <= 0 || (depth as number) <= 0 || (height as number) <= 0) continue;
      seen.add(id);
      const entry: FixtureModel = {
        id,
        kind: kind as FixtureModel['kind'],
        name,
        width: width as number,
        depth: depth as number,
        height: height as number,
        group,
        ...(typeof publisher === 'string' ? { publisher } : {}),
        ...(typeof license === 'string' ? { license } : {}),
        ...(typeof sku === 'string' ? { sku } : {}),
      };
      try {
        await access(join(catalogRoot, group, '缩略图', `${id}.webp`));
        entry.thumbnail = `/api/v1/client/booth-designs/bom/fixture-models/${id}/thumbnail`;
      } catch {
        /* 缩略图不存在，跳过 */
      }
      result.push(entry);
    }
  }
  return result;
}

export async function registerClientFs62BomRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redis: Redis,
  storage: ReturnType<typeof createStorage>,
  config: Config,
) {
  const routes = app.withTypeProvider<TypeProvider>();
  const prefix = '/booth-designs/bom';
  routes.get(`${prefix}/fixture-models`, { schema: { response: { 200: successResponse(fs62FixtureModelsSchema) } } }, async () => {
    const empty = { code: 0 as const, data: { models: [] as FixtureModel[] } };
    // 1. DB 优先（有数据即返回）
    try {
      const dbModels = await listEnabledFixtureModels(pool, storage);
      if (dbModels.length > 0) return { code: 0 as const, data: { models: dbModels as FixtureModel[] } };
    } catch {
      /* fall through */
    }
    // 2. bridge（bridge 运行时返回更完整的缩略图 URL）
    if (config.fs62.bridgeUrl) {
      try {
        const token = (await readFile(config.fs62.bridgeTokenFile, 'utf8')).trim();
        const res = await fetch(`${config.fs62.bridgeUrl.replace(/\/$/, '')}/fixture-models`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
          const body = (await res.json()) as { models?: unknown };
          const models = (Array.isArray(body?.models) ? body.models : []) as FixtureModel[];
          if (models.length > 0) return { code: 0 as const, data: { models } };
        }
      } catch {
        /* bridge 不可用，降级到本地目录 */
      }
    }
    // 3. 本地文件降级
    try {
      const models = await readLocalFixtureModels(config.fs62.assetsDirectory);
      if (models.length > 0) return { code: 0 as const, data: { models } };
    } catch {
      /* 目录不可读，返回空 */
    }
    return empty;
  });
  app.get<{ Params: { id: string } }>(
    `${prefix}/fixture-models/:id/thumbnail`,
    { schema: { params: fs62FixtureModelParams, response: fileResponse('image/webp') } },
    async (request, reply) => {
      const { id } = request.params;
      const catalogRoot = join(config.fs62.assetsDirectory, '03_Blender产品库');
      for (const group of CATALOG_GROUPS) {
        const thumbPath = join(catalogRoot, group, '缩略图', `${id}.webp`);
        try {
          const data = await readFile(thumbPath);
          return reply.type('image/webp').header('Cache-Control', 'public, max-age=86400').send(data);
        } catch {
          continue;
        }
      }
      throw Object.assign(new Error('未找到缩略图'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
    },
  );
  routes.get(
    `${prefix}/model-jobs/latest`,
    { schema: { querystring: fs62ModelJobLatestQuery, response: { 200: successResponse(fs62ModelJobLatestSchema) } } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return {
        code: 0,
        data: await getLatestFs62ModelJob(
          pool,
          storage,
          request.query.designId,
          clientUserId(request),
          request.query.structureOnly ?? false,
        ),
      } as const;
    },
  );
  routes.post(
    `${prefix}/model-jobs`,
    {
      bodyLimit: 12 * 1024 * 1024,
      preHandler: rateLimit(redis, 'fs62ModelGenerate'),
      schema: { body: fs62ModelJobBody, response: { 200: successResponse(fs62ModelJobCreatedSchema) } },
    },
    async request =>
      ({
        code: 0,
        data: await createFs62ModelJob(
          pool,
          clientUserId(request),
          request.body.designId,
          { ...request.body.layout, structureOnly: request.body.structureOnly },
          config.fs62,
          {
            previewFaces: request.body.preview_faces ?? {},
            artworkFiles: request.body.artworkFiles ?? {},
          },
        ),
      }) as const,
  );
  routes.get(
    `${prefix}/model-jobs/:id`,
    { schema: { params: fs62VersionParams, response: { 200: successResponse(fs62ModelJobSchema) } } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return { code: 0, data: await getFs62ModelJob(pool, storage, request.params.id, clientUserId(request)) } as const;
    },
  );
  routes.post(
    `${prefix}/renderings`,
    {
      bodyLimit: 63 * 1024 * 1024,
      preHandler: rateLimit(redis, 'fs62RenderingSave'),
      schema: { response: { 200: successResponse(fs62RenderingSchema) } },
    },
    async (request, reply) => {
      const images: Partial<Record<'front' | 'left' | 'right', Buffer>> = {};
      let designId: string | undefined;
      let designIdSeen = false;
      for await (const part of request.parts({ limits: { fileSize: 20 * 1024 * 1024, files: 3, fields: 1 } })) {
        if (part.type === 'field' && part.fieldname === 'designId' && typeof part.value === 'string') {
          if (designIdSeen) throw Object.assign(new Error('方案 ID 不能重复'), { statusCode: 400, reason: 'REQUEST_ERROR' });
          designIdSeen = true;
          designId = part.value;
          continue;
        }
        if (part.type !== 'file' || !['front', 'left', 'right'].includes(part.fieldname) || part.mimetype !== 'image/png')
          throw Object.assign(new Error('效果图格式无效'), { statusCode: 400, reason: 'IMAGE_INVALID' });
        if (images[part.fieldname as 'front' | 'left' | 'right'])
          throw Object.assign(new Error('效果图视角不能重复'), { statusCode: 400, reason: 'REQUEST_ERROR' });
        const data = await readUploadedFile(part);
        if (data.length < 8 || !data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
          throw Object.assign(new Error('效果图不是有效 PNG'), { statusCode: 400, reason: 'IMAGE_INVALID' });
        images[part.fieldname as 'front' | 'left' | 'right'] = data;
      }
      if (
        !designId ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(designId) ||
        !images.front ||
        !images.left ||
        !images.right
      )
        throw Object.assign(new Error('请提供方案 ID 和完整的三视图效果图'), { statusCode: 400, reason: 'REQUEST_ERROR' });
      await saveFs62Rendering(pool, storage, clientUserId(request), designId, images as Record<'front' | 'left' | 'right', Buffer>);
      reply.header('Cache-Control', 'private, no-store');
      return { code: 0, data: (await getLatestFs62Rendering(pool, storage, clientUserId(request), designId))! } as const;
    },
  );
  routes.get(
    `${prefix}/renderings/latest`,
    { schema: { querystring: fs62RenderingQuery, response: { 200: successResponse(fs62RenderingLatestSchema) } } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return { code: 0, data: await getLatestFs62Rendering(pool, storage, clientUserId(request), request.query.designId) } as const;
    },
  );
  routes.post(
    `${prefix}/preview`,
    {
      preHandler: rateLimit(redis, 'fs62BomPreview'),
      schema: { body: fs62BomPreviewBody, response: { 200: successResponse(fs62BomSchema) } },
    },
    async request =>
      ({
        code: 0,
        data: calculateFs62Bom(request.body.layout, await getFs62BomRules(pool)),
      }) as const,
  );
  routes.post(
    `${prefix}/versions`,
    {
      preHandler: rateLimit(redis, 'fs62BomSave'),
      schema: { body: fs62BomSaveBody, response: { 200: successResponse(fs62BomSavedSchema) } },
    },
    async request => {
      const { designId, name, layout } = request.body;
      return { code: 0, data: await saveFs62Bom(pool, clientUserId(request), designId, name.trim(), layout) } as const;
    },
  );
  app.post<{ Body: { name: string; layout: Fs62Layout } }>(
    `${prefix}/xlsx`,
    {
      preHandler: rateLimit(redis, 'fs62BomExport'),
      schema: { body: fs62BomDraftExportBody, response: fileResponse(FS62_XLSX) },
    },
    async (request, reply) => {
      const { name, layout } = request.body;
      return reply
        .type(FS62_XLSX)
        .header('Content-Disposition', 'attachment; filename="fs62-bom.xlsx"')
        .header('Cache-Control', 'private, no-store')
        .send(await fs62BomWorkbook(name.trim(), layout, calculateFs62Bom(layout, await getFs62BomRules(pool))));
    },
  );
  app.get<{ Params: { id: string } }>(
    `${prefix}/versions/:id/xlsx`,
    {
      preHandler: rateLimit(redis, 'fs62BomExport'),
      schema: { params: fs62VersionParams, response: fileResponse(FS62_XLSX) },
    },
    async (request, reply) => {
      const saved = await getFs62BomVersion(pool, request.params.id, clientUserId(request));
      return reply
        .type(FS62_XLSX)
        .header('Content-Disposition', 'attachment; filename="fs62-bom.xlsx"')
        .header('Cache-Control', 'private, no-store')
        .send(await fs62BomWorkbook(saved.name, saved.layout, saved.bom, saved));
    },
  );
}
