import type { TypeProvider } from '../../type-provider.js';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { createStorage } from '../../../infra/storage.js';
import { clientUserId, issueEventTicket, requirePrincipal } from '../../authentication.js';
import { rateLimit } from '../../rate-limits.js';
import { streamArtworkJobEvents } from './events.js';
import { getArtworkJob, listArtworkJobs, ownedArtworkJob } from '../../../modules/generation/artwork/queries.js';
import { createArtworkOffer } from '../../../modules/generation/artwork/offers.js';
import { artworkArchive, downloadArtworkAsset } from '../../../modules/generation/artwork/download.js';
import { submitArtworkJob } from '../../../modules/generation/artwork/submission.js';
import {
  artworkAssetSchema,
  artworkDownloadSchema,
  artworkEventsSchema,
  artworkJobSchema,
  artworkListSchema,
  artworkOfferSchema,
  artworkSubmissionSchema,
  artworkTicketSchema,
} from './schema.js';

export async function registerArtworkJobRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redis: Redis,
  storage: ReturnType<typeof createStorage>,
) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.post('/scheme-artwork-jobs/:artworkJobId/events-ticket', { schema: artworkTicketSchema }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const userId = clientUserId(request);
    await ownedArtworkJob(pool, userId, request.params.artworkJobId);
    const ticket = await issueEventTicket(redis, 'artwork', {
      subject: request.params.artworkJobId,
      userId,
      token: requirePrincipal(request, 'client').token,
    });
    return { code: 0, data: { ticket } } as const;
  });
  routes.get(
    '/scheme-artwork-jobs/:artworkJobId/events',
    { config: { authentication: 'events', eventTicketPrefix: 'artwork', eventTicketParam: 'artworkJobId' }, schema: artworkEventsSchema },
    async (request, reply) => {
      const userId = clientUserId(request);
      await ownedArtworkJob(pool, userId, request.params.artworkJobId);
      await streamArtworkJobEvents(pool, redis, request.params.artworkJobId, requirePrincipal(request, 'client'), reply);
    },
  );
  routes.post(
    '/scheme-artwork-offers',
    { preHandler: rateLimit(redis, 'generationOffer'), schema: artworkOfferSchema },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const userId = clientUserId(request);
      return { code: 0, data: await createArtworkOffer(pool, redis, userId, request.body) } as const;
    },
  );
  routes.post(
    '/scheme-artwork-jobs',
    { preHandler: rateLimit(redis, 'generation'), schema: artworkSubmissionSchema },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const userId = clientUserId(request);
      const data = await submitArtworkJob(pool, redis, userId, request.body, request.id);
      if (!data.reusedRequest) request.log.info({ jobKind: 'artwork', jobId: data.jobId }, 'generation job accepted');
      return reply.code(data.reusedRequest ? 200 : 202).send({ code: 0, data });
    },
  );
  routes.get('/scheme-artwork-jobs', { schema: artworkListSchema }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const userId = clientUserId(request);
    return { code: 0, data: await listArtworkJobs(pool, userId, request.query) } as const;
  });
  routes.get('/scheme-artwork-jobs/:artworkJobId', { schema: artworkJobSchema }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { code: 0, data: await getArtworkJob(pool, storage, clientUserId(request), request.params.artworkJobId) } as const;
  });
  // 下载返回 zip / 图片文件，不走类型化的 JSON 响应
  app.get<{ Params: { artworkJobId: string } }>(
    '/scheme-artwork-jobs/:artworkJobId/download',
    { schema: artworkDownloadSchema },
    async (request, reply) => {
      const archive = await artworkArchive(pool, storage, clientUserId(request), request.params.artworkJobId);
      return reply
        .header('Cache-Control', 'private, no-store')
        .type('application/zip')
        .header('Content-Disposition', `attachment; filename="artworks.zip"; filename*=UTF-8''${encodeURIComponent(archive.filename)}`)
        .send(archive.stream);
    },
  );
  app.get<{ Params: { artworkJobId: string; assetId: string } }>(
    '/scheme-artwork-jobs/:artworkJobId/assets/:assetId/download',
    { schema: artworkAssetSchema },
    async (request, reply) => {
      const userId = clientUserId(request);
      const { bytes, mimeType, filename } = await downloadArtworkAsset(
        pool,
        storage,
        userId,
        request.params.artworkJobId,
        request.params.assetId,
      );
      return reply
        .header('Cache-Control', 'private, no-store')
        .type(mimeType)
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .send(bytes);
    },
  );
}
