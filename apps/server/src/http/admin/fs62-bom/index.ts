import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { getFs62BomRules, updateFs62BomRules } from '../../../modules/booth-design/bom-rules.js';
import { getFs62BomVersion, listFs62BomVersions } from '../../../modules/booth-design/bom-versions.js';
import { FS62_XLSX, fs62BomWorkbook } from '../../../modules/booth-design/bom-workbook.js';
import { adminUserId } from '../../authentication.js';
import {
  fs62BomDetailSchema,
  fs62BomListQuery,
  fs62BomListSchema,
  fs62BomRuleUpdateBody,
  fs62BomRuleVersionSchema,
  fs62VersionParams,
} from '../../fs62-bom-schema.js';
import { fileResponse, successResponse } from '../../schemas.js';
import type { TypeProvider } from '../../type-provider.js';
import type { createStorage } from '../../../infra/storage.js';
import { getFs62ModelJob, listAdminFs62ModelJobs } from '../../../modules/booth-design/model-jobs.js';
import { fs62ModelJobListQuery, fs62ModelJobListSchema, fs62ModelJobSchema } from '../../fs62-bom-schema.js';

export async function registerAdminFs62BomRoutes(app: FastifyInstance, pool: pg.Pool, storage: ReturnType<typeof createStorage>) {
  const routes = app.withTypeProvider<TypeProvider>();
  const prefix = '/booth-designs/bom/versions';
  const rulesPath = '/booth-designs/bom/rules';
  routes.get(
    '/fs62-model-jobs',
    {
      config: { permissions: ['generation.read'] },
      schema: { querystring: fs62ModelJobListQuery, response: { 200: successResponse(fs62ModelJobListSchema) } },
    },
    async request =>
      ({
        code: 0,
        data: await listAdminFs62ModelJobs(pool, {
          page: request.query.page ?? 1,
          pageSize: request.query.pageSize ?? 20,
          username: request.query.username,
          jobId: request.query.jobId,
          designId: request.query.designId,
          structureOnly: request.query.structureOnly,
          status: request.query.status,
        }),
      }) as const,
  );
  routes.get(
    '/fs62-model-jobs/:id',
    {
      config: { permissions: ['generation.detail'] },
      schema: { params: fs62VersionParams, response: { 200: successResponse(fs62ModelJobSchema) } },
    },
    async request => ({ code: 0, data: await getFs62ModelJob(pool, storage, request.params.id) }) as const,
  );
  routes.get(
    rulesPath,
    {
      config: { permissions: ['fs62-bom-rules.read'] },
      schema: { response: { 200: successResponse(fs62BomRuleVersionSchema) } },
    },
    async () => ({ code: 0, data: await getFs62BomRules(pool) }) as const,
  );
  routes.put(
    rulesPath,
    {
      config: { permissions: ['fs62-bom-rules.write'] },
      schema: { body: fs62BomRuleUpdateBody, response: { 200: successResponse(fs62BomRuleVersionSchema) } },
    },
    async request => {
      const { expectedVersion, settings } = request.body;
      return { code: 0, data: await updateFs62BomRules(pool, expectedVersion, settings, adminUserId(request)) } as const;
    },
  );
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
