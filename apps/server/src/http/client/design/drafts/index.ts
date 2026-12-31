import { designIdentity as identity } from '../browser.js';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { createStorage } from '../../../../infra/storage.js';
import { streamEvents } from '../../../sse.js';
import { loadTemplate, preflightTemplate } from '../../../../modules/design-promotion/derivation.js';
import {
  presentDraft,
  uploadAsset,
  designAssetLink,
  retryLayout,
  cancelLayout,
  layoutProgress,
  initializeBrowser,
  createDraft,
  finishDraft,
  getDraft,
  patchDraft,
} from '../../../../modules/design/records/drafts.js';
import { requirePrincipal, sessionHeartbeat } from '../../../authentication.js';
import { designParams, layout, designBomSaveBody } from '../../../design/bom-schema.js';
import { rateLimit } from '../../../rate-limits.js';
import { successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';

const uuid = designParams.properties.designId;
const sourceType = { type: 'string', enum: ['blank', 'reference', 'concept', 'template'] } as const;
const revision = { type: 'integer', minimum: 1, maximum: 2147483647 } as const;
const referenceAssetIds = { type: 'array', items: uuid, uniqueItems: true, maxItems: 6 } as const;
const changes = { name: designBomSaveBody.properties.name, layout, draft: layout };
const base = { type: 'object', additionalProperties: false } as const;
const dimensions = {
  ...base,
  required: ['width', 'depth', 'height', 'storageCorner'],
  properties: {
    width: { type: 'number', minimum: 0.992, maximum: 24 },
    depth: { type: 'number', minimum: 0.992, maximum: 24 },
    height: { type: 'number', minimum: 0.511, maximum: 6 },
    storageCorner: { type: 'string', enum: ['', 'rear-left', 'rear-right', 'front-left', 'front-right'] },
  },
} as const;
const retry = {
  ...base,
  required: ['revision', 'requestId', 'referenceAssetIds', 'generationInput'],
  properties: { revision, requestId: uuid, referenceAssetIds: { ...referenceAssetIds, minItems: 1 }, generationInput: dimensions },
} as const;
const jobParams = { ...base, required: ['designId', 'jobId'], properties: { designId: uuid, jobId: uuid } } as const;
const create = {
  ...base,
  required: ['requestId', 'sourceType'],
  properties: { ...changes, requestId: uuid, sourceType, referenceAssetIds, generationInput: dimensions, conceptJobId: uuid },
} as const;
const target = { type: 'string', enum: ['new', 'update'] } as const;
const save = { ...base, required: ['revision', 'name', 'target'], properties: { revision, name: changes.name, target } } as const;
const discard = { ...base, required: ['revision'], properties: { revision } } as const;
const edit = { ...base, required: ['requestId'], properties: { requestId: uuid } } as const;
const finished = {
  200: successResponse({ ...base, required: ['designId', 'revision'], properties: { designId: uuid, revision } } as const),
};
const previousDraft = {
  ...base,
  required: ['designId', 'revision', 'action'],
  properties: {
    ...save.properties,
    designId: uuid,
    action: { type: 'string', enum: ['save', 'discard'] },
  },
} as const;
const replace = {
  ...base,
  required: [...previousDraft.required, 'next'],
  properties: {
    ...previousDraft.properties,
    next: {
      ...create,
      properties: { ...create.properties, sourceType: { type: 'string', enum: [...sourceType.enum, 'history'] }, sourceDesignId: uuid },
    },
  },
} as const;
const patch = { ...base, required: ['revision'], minProperties: 2, properties: { ...changes, revision } } as const;
const date = { type: 'string', format: 'date-time' } as const;
const snapshot = { anyOf: [layout, { type: 'null' }] } as const;
const nullableText = { type: ['string', 'null'] } as const;
const job = {
  ...base,
  required: ['jobId', 'status', 'stage', 'reason', 'result'],
  properties: {
    jobId: uuid,
    status: { type: 'string', enum: ['pending', 'generating', 'succeeded', 'failed', 'cancelled'] },
    stage: nullableText,
    reason: nullableText,
    result: snapshot,
  },
} as const;
const draft = {
  ...base,
  required: [
    'layoutJob',
    'referenceUrls',
    'designId',
    'productSystemId',
    'productSystemLabel',
    'productSystemCode',
    'revision',
    'name',
    'sourceType',
    'sourceDesignId',
    'layout',
    'draft',
    'referenceAssetIds',
    'generationInput',
    'conceptJobId',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    layoutJob: { anyOf: [job, { type: 'null' }] },
    referenceUrls: { type: 'array', items: { type: 'string' } },
    designId: uuid,
    productSystemId: uuid,
    productSystemLabel: { type: 'string' },
    productSystemCode: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    revision,
    name: { type: ['string', 'null'] },
    sourceType: { type: 'string', enum: [...sourceType.enum, 'history'] },
    sourceDesignId: { anyOf: [uuid, { type: 'null' }] },
    layout: snapshot,
    draft: snapshot,
    referenceAssetIds,
    generationInput: snapshot,
    conceptJobId: { anyOf: [uuid, { type: 'null' }] },
    createdAt: date,
    updatedAt: date,
  },
} as const;
const response = { 200: successResponse(draft) };
const tags = ['design'];
export async function registerDraftRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redis: Redis,
  secure: boolean,
  storage: Pick<ReturnType<typeof createStorage>, 'signDownload' | 'signDownloadWithName' | 'putBuffer' | 'getBuffer'>,
) {
  const routes = app.withTypeProvider<TypeProvider>();
  const path = '/design/drafts';
  const write = { bodyLimit: 8 * 1024 * 1024, preHandler: rateLimit(redis, 'designDraftWrite', 'designDraftGuest') };
  const assetResponse = {
    200: successResponse({
      ...base,
      required: ['assetId', 'url', 'checksum', 'mimeType', 'byteSize'],
      properties: {
        assetId: uuid,
        url: { type: 'string' },
        checksum: { type: 'string' },
        mimeType: { type: 'string' },
        byteSize: { type: 'integer' },
      },
    } as const),
  };
  routes.post(
    path + '/:designId/assets',
    {
      ...write,
      schema: {
        tags,
        params: designParams,
        body: {
          ...base,
          required: ['revision', 'image', 'checksum'],
          properties: { revision, image: { type: 'string' }, checksum: { type: 'string', pattern: '^[a-f0-9]{64}$' } },
        } as const,
        response: assetResponse,
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return { code: 0, data: await uploadAsset(pool, identity(request), storage, request.params.designId, request.body) } as const;
    },
  );
  for (const operation of ['preview', 'download']) {
    routes.get(
      '/design/:designId/assets/:assetId/' + operation,
      {
        schema: {
          tags,
          params: {
            ...base,
            required: ['designId', 'assetId'],
            properties: { designId: uuid, assetId: uuid },
          } as const,
          response: assetResponse,
        },
      },
      async (request, reply) => {
        reply.header('Cache-Control', 'private, no-store');
        return {
          code: 0,
          data: await designAssetLink(
            pool,
            identity(request),
            storage,
            request.params.designId,
            request.params.assetId,
            operation === 'download',
          ),
        } as const;
      },
    );
  }
  routes.post(
    path + '/browser',
    {
      preHandler: rateLimit(redis, 'designBrowser'),
      schema: {
        tags,
        body: { ...base, properties: { activate: { type: 'boolean' } } },
        response: { 200: successResponse({ ...base, required: ['ready'], properties: { ready: { type: 'boolean' } } }) },
      },
    },
    async (request, reply) => {
      const issued = await initializeBrowser(pool, identity(request), request.body.activate === true);
      if (issued) {
        const options = '; Path=/api/v1/client/design; Max-Age=34560000; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '');
        reply.header('set-cookie', ['booth_design_browser=' + issued.token + options, 'booth_design_guest=' + issued.guest + options]);
      }
      return { code: 0, data: { ready: !issued } } as const;
    },
  );
  routes.get(
    path + '/current',
    { schema: { tags, response: { 200: successResponse({ anyOf: [draft, { type: 'null' }] }) } } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const current = await getDraft(pool, identity(request));
      return { code: 0, data: current ? await presentDraft(pool, storage, current) : null } as const;
    },
  );
  routes.get(path + '/:designId', { schema: { tags, params: designParams, response } }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return {
      code: 0,
      data: await presentDraft(pool, storage, (await getDraft(pool, identity(request), request.params.designId))!),
    } as const;
  });
  routes.post(path, { ...write, schema: { tags, body: create, response } }, async (request, reply) => {
    if (request.principal && ['reference', 'concept'].includes(request.body.sourceType))
      await rateLimit(redis, 'generation')(request, reply);
    return {
      code: 0,
      data: await presentDraft(pool, storage, await createDraft(pool, identity(request), request.body, undefined, storage)),
    } as const;
  });
  routes.patch(
    path + '/:designId',
    { ...write, schema: { tags, params: designParams, body: patch, response } },
    async request =>
      ({
        code: 0,
        data: await presentDraft(pool, storage, await patchDraft(pool, identity(request), request.params.designId, request.body, storage)),
      }) as const,
  );

  routes.post(
    path + '/:designId/save',
    {
      preHandler: rateLimit(redis, 'designRecordSave'),
      schema: { tags, params: designParams, body: save, response: finished },
    },
    async request =>
      ({
        code: 0,
        data: await finishDraft(pool, identity(request), request.params.designId, { ...request.body, action: 'save' }),
      }) as const,
  );
  routes.post(
    path + '/:designId/discard',
    {
      ...write,
      schema: { tags, params: designParams, body: discard, response: finished },
    },
    async request =>
      ({
        code: 0,
        data: await finishDraft(pool, identity(request), request.params.designId, { ...request.body, action: 'discard' }),
      }) as const,
  );
  routes.post(
    '/design/records/from-scheme/:code',
    {
      ...write,
      schema: {
        tags,
        params: { ...base, required: ['code'], properties: { code: { type: 'string', minLength: 1, maxLength: 200 } } } as const,
        body: { ...edit, properties: { ...edit.properties, previous: previousDraft } } as const,
        response,
      },
    },
    async (request, reply) => {
      requirePrincipal(request, 'client');
      reply.header('Cache-Control', 'private, no-store');
      const draft = await createDraft(
        pool,
        identity(request),
        {
          requestId: request.body.requestId,
          sourceType: 'scheme',
          schemeCode: request.params.code,
          preflightTemplate,
          loadTemplate,
        },
        request.body.previous,
        storage,
      );
      return { code: 0, data: await presentDraft(pool, storage, draft) } as const;
    },
  );
  routes.post(
    '/design/records/:designId/edit',
    {
      ...write,
      schema: { tags, params: designParams, body: edit, response },
    },
    async request =>
      ({
        code: 0,
        data: await presentDraft(
          pool,
          storage,
          await createDraft(pool, identity(request), {
            sourceType: 'history',
            sourceDesignId: request.params.designId,
            requestId: request.body.requestId,
          }),
        ),
      }) as const,
  );
  routes.post(path + '/replace', { ...write, schema: { tags, body: replace, response } }, async (request, reply) => {
    const { next, ...previous } = request.body;
    if (request.principal && ['reference', 'concept'].includes(next.sourceType)) await rateLimit(redis, 'generation')(request, reply);
    if (next.sourceType === 'history' && !next.sourceDesignId)
      throw Object.assign(new Error('Missing source'), { statusCode: 400, reason: 'INVALID_REQUEST' });
    const input =
      next.sourceType === 'history'
        ? { sourceType: next.sourceType, sourceDesignId: next.sourceDesignId!, requestId: next.requestId }
        : { ...next, sourceType: next.sourceType };
    return {
      code: 0,
      data: await presentDraft(pool, storage, await createDraft(pool, identity(request), input, previous, storage)),
    } as const;
  });
  const jobs = path + '/:designId/layout-jobs';
  routes.post(
    jobs,
    { preHandler: rateLimit(redis, 'generation'), schema: { tags, params: designParams, body: retry, response } },
    async request =>
      ({
        code: 0,
        data: await presentDraft(pool, storage, await retryLayout(pool, identity(request), request.params.designId, request.body)),
      }) as const,
  );
  routes.post(
    jobs + '/:jobId/cancel',
    {
      preHandler: rateLimit(redis, 'designDraftWrite'),
      schema: { tags, params: jobParams, body: { ...base, required: ['revision'], properties: { revision } }, response },
    },
    async request => {
      const { designId, jobId } = request.params;
      const data = await cancelLayout(pool, identity(request), designId, jobId, request.body.revision);
      await redis
        .publish('design-layout-job:' + jobId, JSON.stringify({ status: 'cancelled', stage: data.layoutJob?.stage, reason: null }))
        .catch(() => undefined);
      return { code: 0, data: await presentDraft(pool, storage, data) } as const;
    },
  );
  routes.get(
    jobs + '/:jobId/events',
    {
      schema: {
        tags,
        params: jobParams,
        response: { 200: { description: '平面任务进度与终态', content: { 'text/event-stream': { schema: { type: 'string' } } } } },
      },
    },
    async (request, reply) => {
      const { designId, jobId } = request.params;
      const actor = identity(request);
      const read = () => layoutProgress(pool, actor, designId, jobId);
      await read();
      const alive = sessionHeartbeat(pool, redis, requirePrincipal(request, 'client'));
      await streamEvents(redis, reply, {
        channels: ['design-layout-job:' + jobId],
        replay: async () => [await read()],
        onHeartbeat: async send => {
          if (!(await alive())) return false;
          const job = await read().catch(() => null);
          if (!job) return false;
          if (!['pending', 'generating'].includes(job.status)) {
            send(job);
            return false;
          }
        },
      });
    },
  );
}
