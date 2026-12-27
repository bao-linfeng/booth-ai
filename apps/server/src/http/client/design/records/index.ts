import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { createStorage } from '../../../../infra/storage.js';
import { clientUserId } from '../../../authentication.js';
import { archiveDesign, listDesigns, loadDesign } from '../../../../modules/design/records/designs.js';
import { clientDesign, designQuery, clientDesignList } from '../../../design/record-schema.js';
import { designParams } from '../../../design/bom-schema.js';
import { successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';
export async function registerClientDesignRecordRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  storage: Pick<ReturnType<typeof createStorage>, 'getBuffer'>,
) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.post(
    '/design/records/:designId/archive',
    {
      schema: {
        tags: ['design'],
        params: designParams,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['expectedRevision'],
          properties: { expectedRevision: { type: 'integer', minimum: 1, maximum: 2147483647 } },
        } as const,
        response: {
          200: successResponse({
            type: 'object',
            additionalProperties: false,
            required: ['archived'],
            properties: { archived: { type: 'boolean' } },
          } as const),
        },
      },
    },
    async request =>
      ({
        code: 0,
        data: await archiveDesign(pool, clientUserId(request), request.params.designId, request.body.expectedRevision),
      }) as const,
  );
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
      return { code: 0, data: await loadDesign(pool, clientUserId(request), request.params.designId, storage) } as const;
    },
  );
}
