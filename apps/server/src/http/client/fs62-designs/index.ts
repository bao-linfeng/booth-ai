import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { rateLimit } from '../../rate-limits.js';
import type pg from 'pg';
import { clientUserId } from '../../authentication.js';
import { listDesigns, saveDesign, loadDesign } from '../../../modules/booth-design/designs.js';
import { designBody, savedDesign, clientDesign, designQuery, clientDesignList } from '../../fs62-design-schema.js';
import { fs62VersionParams } from '../../fs62-bom-schema.js';
import { successResponse } from '../../schemas.js';
import type { TypeProvider } from '../../type-provider.js';
export async function registerClientFs62DesignRoutes(app: FastifyInstance, pool: pg.Pool, redis: Redis) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    '/fs62-designs',
    { schema: { querystring: designQuery, response: { 200: successResponse(clientDesignList) } } },
    async request => ({ code: 0, data: await listDesigns(pool, request.query, clientUserId(request)) }) as const,
  );
  routes.get(
    '/fs62-designs/:id',
    { schema: { params: fs62VersionParams, response: { 200: successResponse(clientDesign) } } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return { code: 0, data: await loadDesign(pool, clientUserId(request), request.params.id) } as const;
    },
  );
  routes.put(
    '/fs62-designs/:id',
    {
      preHandler: rateLimit(redis, 'fs62DesignSave'),
      bodyLimit: 8 * 1024 * 1024,
      schema: { params: fs62VersionParams, body: designBody, response: { 200: successResponse(savedDesign) } },
    },
    async request => ({ code: 0, data: await saveDesign(pool, clientUserId(request), request.params.id, request.body) }) as const,
  );
}
