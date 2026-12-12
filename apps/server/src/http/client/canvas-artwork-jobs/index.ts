import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { createStorage } from '../../../infra/storage.js';
import type { TypeProvider } from '../../type-provider.js';
import { clientUserId, issueEventTicket, requirePrincipal } from '../../authentication.js';
import { rateLimit } from '../../rate-limits.js';
import { streamCanvasArtworkJobEvents } from './events.js';
import { getCanvasArtworkJob, listCanvasArtworkJobs, ownedCanvasArtworkJob } from '../../../modules/generation/canvas-artwork/queries.js';
import { createCanvasArtworkOffer } from '../../../modules/generation/canvas-artwork/offers.js';
import { submitCanvasArtworkJob } from '../../../modules/generation/canvas-artwork/submission.js';
import {
  canvasArtworkEventsSchema,
  canvasArtworkJobSchema,
  canvasArtworkListSchema,
  canvasArtworkOfferSchema,
  canvasArtworkSubmissionSchema,
  canvasArtworkTicketSchema,
} from './schema.js';

export async function registerCanvasArtworkJobRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redis: Redis,
  storage: ReturnType<typeof createStorage>,
) {
  const routes = app.withTypeProvider<TypeProvider>();

  routes.post('/canvas-artwork-jobs/:jobId/events-ticket', { schema: canvasArtworkTicketSchema }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const userId = clientUserId(request);
    await ownedCanvasArtworkJob(pool, userId, request.params.jobId);
    const ticket = await issueEventTicket(redis, 'canvas-artwork', {
      subject: request.params.jobId,
      userId,
      token: requirePrincipal(request, 'client').token,
    });
    return { code: 0, data: { ticket } } as const;
  });

  routes.get(
    '/canvas-artwork-jobs/:jobId/events',
    { config: { authentication: 'events', eventTicketPrefix: 'canvas-artwork' }, schema: canvasArtworkEventsSchema },
    async (request, reply) => {
      const userId = clientUserId(request);
      await ownedCanvasArtworkJob(pool, userId, request.params.jobId);
      await streamCanvasArtworkJobEvents(pool, redis, request.params.jobId, requirePrincipal(request, 'client'), reply);
    },
  );

  routes.post(
    '/canvas-artwork-offers',
    { preHandler: rateLimit(redis, 'generationOffer'), schema: canvasArtworkOfferSchema },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const userId = clientUserId(request);
      return { code: 0, data: await createCanvasArtworkOffer(pool, redis, userId, request.body) } as const;
    },
  );

  routes.post(
    '/canvas-artwork-jobs',
    { preHandler: rateLimit(redis, 'generation'), schema: canvasArtworkSubmissionSchema },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const userId = clientUserId(request);
      const data = await submitCanvasArtworkJob(pool, redis, userId, request.body, request.id);
      if (!data.reusedRequest) request.log.info({ jobKind: 'canvas_artwork', jobId: data.jobId }, 'canvas artwork job accepted');
      return reply.code(data.reusedRequest ? 200 : 202).send({ code: 0, data });
    },
  );

  routes.get('/canvas-artwork-jobs', { schema: canvasArtworkListSchema }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { code: 0, data: await listCanvasArtworkJobs(pool, clientUserId(request)) } as const;
  });

  routes.get('/canvas-artwork-jobs/:jobId', { schema: canvasArtworkJobSchema }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return {
      code: 0,
      data: await getCanvasArtworkJob(pool, storage, clientUserId(request), request.params.jobId),
    } as const;
  });
}
