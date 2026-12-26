import { designBrowser, draftAccess } from '../browser.js';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { createStorage } from '../../../../infra/storage.js';
import { eventsTicketSchema, themeEventsSchema } from '../../scheme-theme-jobs/schema.js';
import { streamJobEvents } from '../../job-events.js';
import { clientUserId, issueEventTicket, requirePrincipal } from '../../../authentication.js';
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
import {
  designModelJobStatus,
  createDesignModelJob,
  getDesignModelJob,
  getLatestDesignModelJob,
} from '../../../../modules/design/models/model-jobs.js';

export function registerClientDesignModelJobsRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redis: Redis,
  storage: ReturnType<typeof createStorage>,
  config: Config,
) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.post(
    '/design/model-jobs/:modelJobId/events-ticket',
    { schema: { tags: ['design'], params: modelJobParams, ...eventsTicketSchema } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const principal = requirePrincipal(request, 'client');
      const subject = request.params.modelJobId;
      await designModelJobStatus(pool, principal.localId, subject);
      const ticket = await issueEventTicket(redis, 'design-model', { subject, userId: principal.localId, token: principal.token });
      return { code: 0, data: { ticket } } as const;
    },
  );
  routes.get(
    '/design/model-jobs/:modelJobId/events',
    {
      config: { authentication: 'events', eventTicketPrefix: 'design-model', eventTicketParam: 'modelJobId' },
      schema: { tags: ['design'], params: modelJobParams, ...themeEventsSchema },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request, 'client');
      const id = request.params.modelJobId;
      const snapshot = () => designModelJobStatus(pool, principal.localId, id);
      await snapshot();
      await streamJobEvents(pool, redis, principal, reply, `design-model-job:${id}`, snapshot);
    },
  );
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
          designBrowser(request),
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
          request.body.layout,
          request.body.modelType ?? 'full',
          config.designRenderer,
          {
            previewFaces: request.body.preview_faces ?? {},
            artworkFiles: request.body.artworkFiles ?? {},
          },
          draftAccess(request, request.body.draftRevision),
        ),
      }) as const,
  );
  routes.get(
    `/design/model-jobs/:modelJobId`,
    { schema: { tags: ['design'], params: modelJobParams, response: { 200: successResponse(designModelJobSchema) } } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return {
        code: 0,
        data: await getDesignModelJob(pool, storage, request.params.modelJobId, clientUserId(request), designBrowser(request)),
      } as const;
    },
  );
}
