import { promotedSchemeCodes } from '../../../../modules/schemes/promotion.js';
import { hasAdminPermission } from '../../authorization.js';
import { requirePrincipal } from '../../../authentication.js';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { createStorage } from '../../../../infra/storage.js';
import { listDesigns, inspectDesign } from '../../../../modules/design/records/designs.js';
import { adminDesign, adminDesignQuery, designList } from '../../../design/record-schema.js';
import { designParams } from '../../../design/bom-schema.js';
import { successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';
export async function registerAdminDesignRecordRoutes(app: FastifyInstance, pool: pg.Pool, storage: ReturnType<typeof createStorage>) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    '/design/records',
    {
      config: { permissions: ['design-records.read'] },
      schema: { tags: ['admin-design'], querystring: adminDesignQuery, response: { 200: successResponse(designList) } },
    },
    async request => ({ code: 0, data: await listDesigns(pool, request.query) }) as const,
  );
  routes.get(
    '/design/records/:designId',
    {
      config: { permissions: ['design-records.detail'] },
      schema: { tags: ['admin-design'], params: designParams, response: { 200: successResponse(adminDesign) } },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const data = await inspectDesign(pool, storage, request.params.designId);
      if (!hasAdminPermission(requirePrincipal(request, 'admin').permissions, 'schemes.read')) return { code: 0, data } as const;
      return { code: 0, data: { ...data, promotedSchemeCodes: await promotedSchemeCodes(pool, request.params.designId) } } as const;
    },
  );
}
