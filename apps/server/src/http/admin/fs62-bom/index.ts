import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { getFs62BomVersion, listFs62BomVersions } from '../../../modules/booth-design/bom-versions.js';
import { FS62_XLSX, fs62BomWorkbook } from '../../../modules/booth-design/bom-workbook.js';
import { fs62BomDetailSchema, fs62BomListQuery, fs62BomListSchema, fs62VersionParams } from '../../fs62-bom-schema.js';
import { fileResponse, successResponse } from '../../schemas.js';
import type { TypeProvider } from '../../type-provider.js';

export async function registerAdminFs62BomRoutes(app: FastifyInstance, pool: pg.Pool) {
  const routes = app.withTypeProvider<TypeProvider>();
  const prefix = '/booth-designs/bom/versions';
  routes.get(
    prefix,
    {
      config: { permissions: ['fs62-bom.read'] },
      schema: { querystring: fs62BomListQuery, response: { 200: successResponse(fs62BomListSchema) } },
    },
    async request => ({ code: 0, data: await listFs62BomVersions(pool, request.query) }) as const,
  );
  routes.get(
    `${prefix}/:id`,
    {
      config: { permissions: ['fs62-bom.read'] },
      schema: { params: fs62VersionParams, response: { 200: successResponse(fs62BomDetailSchema) } },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return { code: 0, data: await getFs62BomVersion(pool, request.params.id) } as const;
    },
  );
  app.get<{ Params: { id: string } }>(
    `${prefix}/:id/xlsx`,
    {
      config: { permissions: ['fs62-bom.read'] },
      schema: { params: fs62VersionParams, response: fileResponse(FS62_XLSX) },
    },
    async (request, reply) => {
      const saved = await getFs62BomVersion(pool, request.params.id);
      return reply
        .type(FS62_XLSX)
        .header('Content-Disposition', 'attachment; filename="fs62-bom.xlsx"')
        .header('Cache-Control', 'private, no-store')
        .send(await fs62BomWorkbook(saved.name, saved.layout, saved.bom, saved));
    },
  );
}
