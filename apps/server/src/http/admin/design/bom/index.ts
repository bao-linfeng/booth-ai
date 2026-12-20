import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { defaultDesignSystem } from '../../../../modules/design/product-systems/index.js';
import { getDesignBomVersion, listDesignBomVersions } from '../../../../modules/design/bom/bom-versions.js';
import { DESIGN_BOM_XLSX, designBomWorkbook } from '../../../../modules/design/bom/bom-workbook.js';
import { adminUserId } from '../../../authentication.js';
import {
  designBomDetailSchema,
  designBomListQuery,
  designBomListSchema,
  designBomRuleUpdateBody,
  designBomRuleVersionSchema,
  bomVersionParams,
} from '../../../design/bom-schema.js';
import { fileResponse, successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';
import type { createStorage } from '../../../../infra/storage.js';
import { registerAdminDesignModelJobsRoutes } from '../model-jobs/index.js';

export async function registerAdminDesignBomRoutes(app: FastifyInstance, pool: pg.Pool, storage: ReturnType<typeof createStorage>) {
  const routes = app.withTypeProvider<TypeProvider>();
  const prefix = '/design/bom/versions';
  const rulesPath = '/design/bom/rules';
  registerAdminDesignModelJobsRoutes(app, pool, storage);
  routes.get(
    rulesPath,
    {
      config: { permissions: ['design-bom-rules.read'] },
      schema: { tags: ['admin-design'], response: { 200: successResponse(designBomRuleVersionSchema) } },
    },
    async () => ({ code: 0, data: await defaultDesignSystem.getRules(pool) }) as const,
  );
  routes.put(
    rulesPath,
    {
      config: { permissions: ['design-bom-rules.write'] },
      schema: { tags: ['admin-design'], body: designBomRuleUpdateBody, response: { 200: successResponse(designBomRuleVersionSchema) } },
    },
    async request => {
      const { expectedVersion, settings } = request.body;
      return { code: 0, data: await defaultDesignSystem.updateRules(pool, expectedVersion, settings, adminUserId(request)) } as const;
    },
  );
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
