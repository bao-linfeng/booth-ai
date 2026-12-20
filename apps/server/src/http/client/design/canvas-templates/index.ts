import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { TypeProvider } from '../../../type-provider.js';
import { successResponse } from '../../../schemas.js';
import { listEnabledCanvasTemplates } from '../../../../modules/design/canvas-templates/service.js';

const tags = ['design'];
const templateItem = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'key', 'name', 'description', 'paper', 'ink', 'accent', 'marks', 'sortOrder'],
  properties: {
    id: { type: 'string' },
    key: { type: 'string' },
    name: { type: 'string' },
    description: { type: 'string' },
    paper: { type: 'string' },
    ink: { type: 'string' },
    accent: { type: 'string' },
    marks: { type: 'string' },
    sortOrder: { type: 'integer' },
  },
} as const;

export async function registerClientCanvasTemplateRoutes(app: FastifyInstance, pool: pg.Pool): Promise<void> {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    '/design/canvas-templates',
    {
      config: { authentication: 'public' },
      schema: {
        tags,
        response: {
          200: successResponse({
            type: 'object',
            additionalProperties: false,
            required: ['items'],
            properties: { items: { type: 'array', items: templateItem } },
          }),
        },
      },
    },
    async (_request, reply) => {
      reply.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      return { code: 0, data: { items: await listEnabledCanvasTemplates(pool) } } as const;
    },
  );
}
