import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { createStorage } from '../../../infra/storage.js';
import { listDesigns, inspectDesign } from '../../../modules/booth-design/designs.js';
import { adminDesign, adminDesignQuery, designList } from '../../fs62-design-schema.js';
import { fs62VersionParams } from '../../fs62-bom-schema.js';
import { successResponse } from '../../schemas.js';
import type { TypeProvider } from '../../type-provider.js';
export async function registerAdminFs62DesignRoutes(app: FastifyInstance, pool: pg.Pool, storage: ReturnType<typeof createStorage>) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    '/fs62-designs',
    {
      config: { permissions: ['generation.read'] },
      schema: { querystring: adminDesignQuery, response: { 200: successResponse(designList) } },
    },
    async request => ({ code: 0, data: await listDesigns(pool, request.query) }) as const,
  );
  routes.get(
    '/fs62-designs/:id',
    {
      config: { permissions: ['generation.detail'] },
      schema: { params: fs62VersionParams, response: { 200: successResponse(adminDesign) } },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return { code: 0, data: await inspectDesign(pool, storage, request.params.id) } as const;
    },
  );
}
