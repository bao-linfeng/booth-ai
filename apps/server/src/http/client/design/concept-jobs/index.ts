import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import type { createStorage } from '../../../../infra/storage.js';
import { clientUserId } from '../../../authentication.js';
import { readUploadedFile } from '../../../uploads.js';
import { rateLimit } from '../../../rate-limits.js';
import { streamEvents } from '../../../sse.js';
import {
  getConceptJob,
  listConceptJobs,
  selectConceptResult,
  submitConcept,
  uploadConceptReference,
  createConceptHandoff,
  redeemConceptHandoff,
  accessConceptJob,
} from '../../../../modules/design/concepts/service.js';
import {
  capabilitiesSchema,
  handoffSchema,
  jobIdSchema,
  jobsSchema,
  redeemHandoffSchema,
  selectResultSchema,
  submitSchema,
  uploadSchema,
  conceptJobEventsSchema,
} from './schema.js';
import type { TypeProvider } from '../../../type-provider.js';
import { assignedAiModels } from '../../../../infra/ai/config.js';

export async function registerBoothDesignRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redis: Redis,
  storage: ReturnType<typeof createStorage>,
) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get('/design/capabilities', { schema: { tags: ['design'], ...capabilitiesSchema } }, async (_request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const model = (await assignedAiModels(pool, 'design_concept'))[0];
    const planModel = (await assignedAiModels(pool, 'design_layout'))[0];
    const liveGenerationAvailable = Boolean(model);
    return {
      code: 0,
      data: {
        mode: 'generated',
        liveGenerationAvailable,
        planGenerationAvailable: Boolean(planModel),
        unitCredits: model?.unitCredits ?? null,
        limits: {
          minArea: 1,
          maxArea: 576,
          maxDescriptionLength: 300,
          maxReferenceBytes: 30 * 1024 * 1024,
          maxReferencePixels: 8_000_000,
        },
      },
    } as const;
  });
  routes.post(
    '/design/concept-assets',
    { bodyLimit: 31 * 1024 * 1024, preHandler: rateLimit(redis, 'generation'), schema: { tags: ['design'], ...uploadSchema } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const uploaded = await request.file({ limits: { fileSize: 30 * 1024 * 1024 } });
      if (!uploaded) throw Object.assign(new Error('请上传一张参考图'), { statusCode: 400, reason: 'FILE_REQUIRED' });
      const buffer = await readUploadedFile(uploaded);
      const data = await uploadConceptReference(pool, storage, clientUserId(request), {
        buffer,
        originalFilename: uploaded.filename,
        mimeType: uploaded.mimetype,
      });
      return reply.code(201).send({ code: 0, data });
    },
  );
  routes.post(
    '/design/concept-jobs',
    { preHandler: rateLimit(redis, 'generation'), schema: { tags: ['design'], ...submitSchema } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const data = await submitConcept(pool, clientUserId(request), request.body.requestKey, request.body.expectedUnitCredits, {
        ...request.body.input,
        height: request.body.input.height ?? 2.5,
        round: request.body.input.round ?? 0,
      });
      return reply.code(data.reusedRequest ? 200 : 201).send({ code: 0, data });
    },
  );
  routes.get('/design/concept-jobs', { schema: { tags: ['design'], ...jobsSchema } }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { code: 0, data: await listConceptJobs(pool, storage, clientUserId(request)) } as const;
  });
  routes.get('/design/concept-jobs/:conceptJobId', { schema: { tags: ['design'], ...jobIdSchema } }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { code: 0, data: await getConceptJob(pool, storage, clientUserId(request), request.params.conceptJobId) } as const;
  });
  routes.get(
    '/design/concept-jobs/:conceptJobId/events',
    { schema: { tags: ['design'], ...conceptJobEventsSchema } },
    async (request, reply) => {
      const userId = clientUserId(request);
      const { conceptJobId: jobId } = request.params;
      await accessConceptJob(pool, userId, jobId);
      reply.header('Cache-Control', 'private, no-store');
      await streamEvents(redis, reply, {
        channels: [`booth-concept-job:${jobId}`],
        replay: async () => {
          const job = await getConceptJob(pool, storage, userId, jobId);
          return [{ type: 'snapshot', ...job }];
        },
        onHeartbeat: async () => {
          try {
            const { status } = await accessConceptJob(pool, userId, jobId);
            if (['succeeded', 'partially_succeeded', 'failed'].includes(status)) return false;
          } catch {
            return false;
          }
        },
        heartbeatMs: 30_000,
      });
    },
  );
  routes.post(
    '/design/concept-jobs/:conceptJobId/selection',
    { schema: { tags: ['design'], ...selectResultSchema } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return {
        code: 0,
        data: await selectConceptResult(pool, clientUserId(request), request.params.conceptJobId, request.body.round, request.body.index),
      } as const;
    },
  );
  routes.post('/design/concept-jobs/:conceptJobId/handoff', { schema: { tags: ['design'], ...handoffSchema } }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return {
      code: 0,
      data: await createConceptHandoff(pool, clientUserId(request), request.params.conceptJobId, request.body.index),
    } as const;
  });
  routes.post(
    '/design/handoffs/redeem',
    { config: { authentication: 'public' }, schema: { tags: ['design'], ...redeemHandoffSchema } },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return { code: 0, data: await redeemConceptHandoff(pool, storage, request.body.ticket) } as const;
    },
  );
}
