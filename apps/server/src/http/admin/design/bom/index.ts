import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { registerRuleRoutes } from './rules.js';
import { confirmDesignBom, getDesignBomVersion, listDesignBomVersions } from '../../../../modules/design/bom/bom-versions.js';
import { DESIGN_BOM_XLSX, designBomWorkbook } from '../../../../modules/design/bom/bom-workbook.js';

import {
  designBomDetailSchema,
  designBomListQuery,
  designBomListSchema,
  bomVersionParams,
  bomReviewSchema,
  bomReviewBody,
} from '../../../design/bom-schema.js';
import { adminUserId } from '../../../authentication.js';
import { requireAdminPermission } from '../../authorization.js';
import { fileResponse, successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';
import type { createStorage } from '../../../../infra/storage.js';
import { registerAdminDesignModelJobsRoutes } from '../model-jobs/index.js';

export async function registerAdminDesignBomRoutes(app: FastifyInstance, pool: pg.Pool, storage: ReturnType<typeof createStorage>) {
  const routes = app.withTypeProvider<TypeProvider>();
  const prefix = '/design/bom/versions';
  registerAdminDesignModelJobsRoutes(app, pool, storage);
  registerRuleRoutes(app, pool);
  routes.get(
    prefix,
    {
      config: { permissions: ['design-bom.read'] },
      schema: { tags: ['admin-design'], querystring: designBomListQuery, response: { 200: successResponse(designBomListSchema) } },
    },
    async request => ({ code: 0, data: await listDesignBomVersions(pool, request.query) }) as const,
  );
  routes.get(
    `${prefix}/:bomVersionId`,
    {
      config: { permissions: ['design-bom.read'] },
      schema: { tags: ['admin-design'], params: bomVersionParams, response: { 200: successResponse(designBomDetailSchema) } },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return { code: 0, data: await getDesignBomVersion(pool, request.params.bomVersionId) } as const;
    },
  );
  routes.post(
    `${prefix}/:bomVersionId/confirm`,
    {
      config: { permissions: ['design-bom-rules.publish'] },
      schema: {
        tags: ['admin-design'],
        params: bomVersionParams,
        body: bomReviewBody,
        response: { 200: successResponse(bomReviewSchema) },
      },
    },
    async request => {
      requireAdminPermission(request, 'design-bom.read');
      return {
        code: 0,
        data: await confirmDesignBom(pool, request.params.bomVersionId, adminUserId(request), request.body.description),
      } as const;
    },
  );
  app.get<{ Params: { bomVersionId: string } }>(
    `${prefix}/:bomVersionId/export`,
    {
      config: { permissions: ['design-bom.read'] },
      schema: { tags: ['admin-design'], params: bomVersionParams, response: fileResponse(DESIGN_BOM_XLSX) },
    },
    async (request, reply) => {
      const saved = await getDesignBomVersion(pool, request.params.bomVersionId);
      return reply
        .type(DESIGN_BOM_XLSX)
        .header('Content-Disposition', 'attachment; filename="design-bom.xlsx"')
        .header('Cache-Control', 'private, no-store')
        .send(await designBomWorkbook(saved.name, saved.layout, saved.bom, saved));
    },
  );
}
