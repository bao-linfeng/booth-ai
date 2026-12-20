import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { createStorage } from '../../../../infra/storage.js';
import { clientUserId } from '../../../authentication.js';
import {
  modelJobParams,
  designModelJobBody,
  designModelJobCreatedSchema,
  designModelJobSchema,
  designModelJobLatestQuery,
  designModelJobLatestSchema,
} from '../../../design/bom-schema.js';
import { rateLimit } from '../../../rate-limits.js';
import { successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';
import type { Config } from '../../../../config.js';
import { createDesignModelJob, getDesignModelJob, getLatestDesignModelJob } from '../../../../modules/design/models/model-jobs.js';

export function registerClientDesignModelJobsRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redis: Redis,
  storage: ReturnType<typeof createStorage>,
  config: Config,
) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    `/design/model-jobs/latest`,
    {
      schema: { tags: ['design'], querystring: designModelJobLatestQuery, response: { 200: successResponse(designModelJobLatestSchema) } },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return {
        code: 0,
        data: await getLatestDesignModelJob(
          pool,
          storage,
          request.query.designId,
          clientUserId(request),
          request.query.sourceHash,
          request.query.modelType ?? 'full',
        ),
      } as const;
    },
  );
  routes.post(
    `/design/model-jobs`,
    {
      bodyLimit: 12 * 1024 * 1024,
      preHandler: rateLimit(redis, 'designModelGenerate'),
      schema: { tags: ['design'], body: designModelJobBody, response: { 200: successResponse(designModelJobCreatedSchema) } },
    },
    async request =>
      ({
        code: 0,
        data: await createDesignModelJob(
          pool,
          clientUserId(request),
          request.body.designId,
          request.body.sourceHash,
          { ...request.body.layout, structureOnly: request.body.modelType === 'structure' },
          config.designRenderer,
          {
            previewFaces: request.body.preview_faces ?? {},
            artworkFiles: request.body.artworkFiles ?? {},
          },
        ),
      }) as const,
  );
  routes.get(
    `/design/model-jobs/:modelJobId`,
    { schema: { tags: ['design'], params: modelJobParams, response: { 200: successResponse(designModelJobSchema) } } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return { code: 0, data: await getDesignModelJob(pool, storage, request.params.modelJobId, clientUserId(request)) } as const;
    },
  );
}
