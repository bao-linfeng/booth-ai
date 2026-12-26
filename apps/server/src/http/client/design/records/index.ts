import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { clientUserId } from '../../../authentication.js';
import { listDesigns, loadDesign } from '../../../../modules/design/records/designs.js';
import { clientDesign, designQuery, clientDesignList } from '../../../design/record-schema.js';
import { designParams } from '../../../design/bom-schema.js';
import { successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';
export async function registerClientDesignRecordRoutes(app: FastifyInstance, pool: pg.Pool) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    '/design/records',
    { schema: { tags: ['design'], querystring: designQuery, response: { 200: successResponse(clientDesignList) } } },
    async request => ({ code: 0, data: await listDesigns(pool, request.query, clientUserId(request)) }) as const,
  );
  routes.get(
    '/design/records/:designId',
    { schema: { tags: ['design'], params: designParams, response: { 200: successResponse(clientDesign) } } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return { code: 0, data: await loadDesign(pool, clientUserId(request), request.params.designId) } as const;
    },
  );
}
