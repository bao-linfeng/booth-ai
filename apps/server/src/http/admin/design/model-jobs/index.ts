import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { modelJobParams } from '../../../design/bom-schema.js';
import { successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';
import type { createStorage } from '../../../../infra/storage.js';
import { getDesignModelJob, listAdminDesignModelJobs } from '../../../../modules/design/models/model-jobs.js';
import { designModelJobListQuery, designModelJobListSchema, designModelJobSchema } from '../../../design/bom-schema.js';

export function registerAdminDesignModelJobsRoutes(app: FastifyInstance, pool: pg.Pool, storage: ReturnType<typeof createStorage>) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    '/design/model-jobs',
    {
      config: { permissions: ['design-model-jobs.read'] },
      schema: {
        tags: ['admin-design'],
        querystring: designModelJobListQuery,
        response: { 200: successResponse(designModelJobListSchema) },
      },
    },
    async request =>
      ({
        code: 0,
        data: await listAdminDesignModelJobs(pool, {
          page: request.query.page ?? 1,
          pageSize: request.query.pageSize ?? 20,
          username: request.query.username,
          modelJobId: request.query.modelJobId,
          designId: request.query.designId,
          modelType: request.query.modelType,
          status: request.query.status,
        }),
      }) as const,
  );
  routes.get(
    '/design/model-jobs/:modelJobId',
    {
      config: { permissions: ['design-model-jobs.detail'] },
      schema: { tags: ['admin-design'], params: modelJobParams, response: { 200: successResponse(designModelJobSchema) } },
    },
    async request => ({ code: 0, data: await getDesignModelJob(pool, storage, request.params.modelJobId) }) as const,
  );
}
