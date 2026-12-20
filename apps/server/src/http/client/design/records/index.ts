import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { rateLimit } from '../../../rate-limits.js';
import type pg from 'pg';
import { clientUserId } from '../../../authentication.js';
import { listDesigns, saveDesign, loadDesign } from '../../../../modules/design/records/designs.js';
import { designBody, savedDesign, clientDesign, designQuery, clientDesignList } from '../../../design/record-schema.js';
import { designParams } from '../../../design/bom-schema.js';
import { successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';
export async function registerClientDesignRecordRoutes(app: FastifyInstance, pool: pg.Pool, redis: Redis) {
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
  routes.put(
    '/design/records/:designId',
    {
      preHandler: rateLimit(redis, 'designRecordSave'),
      bodyLimit: 8 * 1024 * 1024,
      schema: { tags: ['design'], params: designParams, body: designBody, response: { 200: successResponse(savedDesign) } },
    },
    async request => ({ code: 0, data: await saveDesign(pool, clientUserId(request), request.params.designId, request.body) }) as const,
  );
}
