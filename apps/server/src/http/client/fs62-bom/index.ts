import { readFile } from 'node:fs/promises';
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
} from '../../fs62-bom-schema.js';
import { rateLimit } from '../../rate-limits.js';
import { fileResponse, successResponse } from '../../schemas.js';
import type { TypeProvider } from '../../type-provider.js';
import type { Config } from '../../../config.js';
import { createFs62ModelJob, getFs62ModelJob, getLatestFs62ModelJob } from '../../../modules/booth-design/model-jobs.js';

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
    const empty = { code: 0 as const, data: { models: [] as FixtureModel[] } };
    if (!config.fs62.bridgeUrl) return empty;
    try {
      const token = (await readFile(config.fs62.bridgeTokenFile, 'utf8')).trim();
      const headers = { Authorization: `Bearer ${token}` };
      const res = await fetch(`${config.fs62.bridgeUrl.replace(/\/$/, '')}/fixture-models`, {
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return empty;
      const body = (await res.json()) as { models?: unknown };
      const models = (Array.isArray(body?.models) ? body.models : []) as FixtureModel[];
      return { code: 0 as const, data: { models } };
    } catch {
      return empty;
    }
  });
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
