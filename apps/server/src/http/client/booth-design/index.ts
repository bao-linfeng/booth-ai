import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import type { createStorage } from '../../../infra/storage.js';
import { clientUserId } from '../../authentication.js';
import { readUploadedFile } from '../../uploads.js';
import { rateLimit } from '../../rate-limits.js';
import { streamEvents } from '../../sse.js';
import {
  getConceptJob,
  listConceptJobs,
  selectConceptResult,
  submitConcept,
  uploadConceptReference,
  createConceptHandoff,
  redeemConceptHandoff,
  inferBoothPlan,
  accessConceptJob,
} from '../../../modules/booth-design/service.js';
import {
  canvasTemplatesSchema,
  capabilitiesSchema,
  handoffSchema,
  jobIdSchema,
  jobsSchema,
  redeemHandoffSchema,
  selectResultSchema,
  submitSchema,
  uploadSchema,
  inferPlanSchema,
  conceptJobEventsSchema,
} from './schema.js';
import { listEnabledCanvasTemplates } from '../../../modules/canvas-templates/service.js';
import type { TypeProvider } from '../../type-provider.js';
import { assignedAiModels } from '../../../infra/ai/config.js';
import { errorCode, logger } from '../../../infra/logger.js';

export async function registerBoothDesignRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redis: Redis,
  storage: ReturnType<typeof createStorage>,
  config: import('../../../config.js').Config,
) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get('/booth-designs/capabilities', { schema: capabilitiesSchema }, async (_request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const model = (await assignedAiModels(pool, 'booth_concept'))[0];
    const planModel = (await assignedAiModels(pool, 'booth_plan'))[0];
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
    '/booth-designs/concept-assets',
    { bodyLimit: 31 * 1024 * 1024, preHandler: rateLimit(redis, 'generation'), schema: uploadSchema },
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
    '/booth-designs/infer-plan',
    { preHandler: rateLimit(redis, 'generation'), schema: inferPlanSchema },
    async (request, reply) => {
      const { assetIds, ...dimensions } = request.body;
      const response = reply.raw;
      const controller = new AbortController();
      let closed = false;
      let heartbeat: NodeJS.Timeout | undefined;
      let stage: 'loading_images' | 'preparing_model' | 'generating' | 'validating' = 'loading_images';
      const close = () => {
        closed = true;
        controller.abort();
      };
      response.once('close', close);
      reply.hijack();
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) response.setHeader(name, value);
      }
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      heartbeat = setInterval(() => response.write(': keep-alive\n\n'), 15_000);
      try {
        const plan = await inferBoothPlan(
          pool,
          config,
          storage,
          clientUserId(request),
          assetIds,
          dimensions,
          progressStage => {
            stage = progressStage;
            response.write(`event: progress\ndata: ${JSON.stringify({ stage: progressStage })}\n\n`);
          },
          controller.signal,
        );
        if (closed) return;
        response.write(`event: result\ndata: ${JSON.stringify(plan)}\n\n`);
        response.end();
      } catch (error) {
        if (closed) return;
        const statusCode = (error as { statusCode?: number }).statusCode;
        const reason = (error as { reason?: string }).reason ?? boothPlanStageFailureReason(stage);
        const providerCode = (error as { providerCode?: string }).providerCode;
        const diagnosticCode = (error as { diagnosticCode?: string }).diagnosticCode;
        const providerStatus = (error as { providerStatus?: number }).providerStatus;
        const modelId = (error as { modelId?: string }).modelId;
        logger.warn(
          {
            operation: 'booth_plan_inference',
            requestId: request.id,
            stage,
            reason,
            code: providerCode ?? diagnosticCode ?? errorCode(error),
            ...(modelId ? { modelId } : {}),
            ...(providerStatus ? { providerStatus } : {}),
            ...(statusCode ? { statusCode } : {}),
          },
          'Booth plan inference failed',
        );
        response.write(`event: error\ndata: ${JSON.stringify({ reason })}\n\n`);
        response.end();
      } finally {
        clearInterval(heartbeat);
        response.off('close', close);
      }
    },
  );
  routes.post(
    '/booth-designs/concept-jobs',
    { preHandler: rateLimit(redis, 'generation'), schema: submitSchema },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const data = await submitConcept(pool, clientUserId(request), request.body.requestKey, {
        ...request.body.input,
        height: request.body.input.height ?? 2.5,
        round: request.body.input.round ?? 0,
      });
      return reply.code(data.reusedRequest ? 200 : 201).send({ code: 0, data });
    },
  );
  routes.get('/booth-designs/concept-jobs', { schema: jobsSchema }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { code: 0, data: await listConceptJobs(pool, storage, clientUserId(request)) } as const;
  });
  routes.get('/booth-designs/concept-jobs/:jobId', { schema: jobIdSchema }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { code: 0, data: await getConceptJob(pool, storage, clientUserId(request), request.params.jobId) } as const;
  });
  routes.get('/booth-designs/concept-jobs/:jobId/events', { schema: conceptJobEventsSchema }, async (request, reply) => {
    const userId = clientUserId(request);
    const { jobId } = request.params;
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
  });
  routes.post('/booth-designs/concept-jobs/:jobId/selection', { schema: selectResultSchema }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return {
      code: 0,
      data: await selectConceptResult(pool, clientUserId(request), request.params.jobId, request.body.round, request.body.index),
    } as const;
  });
  routes.post('/booth-designs/concept-jobs/:jobId/handoff', { schema: handoffSchema }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return {
      code: 0,
      data: await createConceptHandoff(pool, clientUserId(request), request.params.jobId, request.body.index),
    } as const;
  });
  routes.post(
    '/booth-designs/handoff/redeem',
    { config: { authentication: 'public' }, schema: redeemHandoffSchema },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return { code: 0, data: await redeemConceptHandoff(pool, storage, request.body.ticket) } as const;
    },
  );
  routes.get(
    '/booth-designs/canvas-templates',
    { config: { authentication: 'public' }, schema: canvasTemplatesSchema },
    async (_request, reply) => {
      reply.header('Cache-Control', 'public, max-age=60');
      const templates = await listEnabledCanvasTemplates(pool);
      return { code: 0, data: { templates } } as const;
    },
  );
}

function boothPlanStageFailureReason(stage: 'loading_images' | 'preparing_model' | 'generating' | 'validating') {
  if (stage === 'loading_images') return 'BOOTH_PLAN_IMAGE_LOADING_FAILED';
  if (stage === 'preparing_model') return 'BOOTH_PLAN_MODEL_PREPARATION_FAILED';
  if (stage === 'generating') return 'BOOTH_PLAN_PROVIDER_REQUEST_FAILED';
  return 'BOOTH_PLAN_VALIDATION_FAILED';
}
