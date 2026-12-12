import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import { calculateFs62Bom, type Fs62Layout } from '../../../modules/booth-design/bom.js';
import { getFs62BomVersion, saveFs62Bom } from '../../../modules/booth-design/bom-versions.js';
import { FS62_XLSX, fs62BomWorkbook } from '../../../modules/booth-design/bom-workbook.js';
import { clientUserId } from '../../authentication.js';
import {
  fs62BomDraftExportBody,
  fs62BomPreviewBody,
  fs62BomSaveBody,
  fs62BomSavedSchema,
  fs62BomSchema,
  fs62VersionParams,
} from '../../fs62-bom-schema.js';
import { rateLimit } from '../../rate-limits.js';
import { fileResponse, successResponse } from '../../schemas.js';
import type { TypeProvider } from '../../type-provider.js';

export async function registerClientFs62BomRoutes(app: FastifyInstance, pool: pg.Pool, redis: Redis) {
  const routes = app.withTypeProvider<TypeProvider>();
  const prefix = '/booth-designs/bom';
  routes.post(
    `${prefix}/preview`,
    {
      preHandler: rateLimit(redis, 'fs62BomPreview'),
      schema: { body: fs62BomPreviewBody, response: { 200: successResponse(fs62BomSchema) } },
    },
    async request =>
      ({
        code: 0,
        data: calculateFs62Bom(request.body.layout),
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
        .send(await fs62BomWorkbook(name.trim(), layout, calculateFs62Bom(layout)));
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
