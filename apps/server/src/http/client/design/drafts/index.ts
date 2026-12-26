import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import { initializeBrowser, createDraft, getDraft, patchDraft } from '../../../../modules/design/records/drafts.js';
import { optionalClientUserId } from '../../../authentication.js';
import { designParams, layout } from '../../../design/bom-schema.js';
import { designBody } from '../../../design/record-schema.js';
import { rateLimit } from '../../../rate-limits.js';
import { successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';

const uuid = designParams.properties.designId;
const sourceType = { type: 'string', enum: ['blank', 'reference', 'concept', 'template'] } as const;
const revision = { type: 'integer', minimum: 1, maximum: 2147483647 } as const;
const referenceAssetIds = { type: 'array', items: uuid, uniqueItems: true, maxItems: 6 } as const;
const changes = { name: designBody.properties.name, layout, draft: layout };
const base = { type: 'object', additionalProperties: false } as const;
const create = {
  ...base,
  required: ['requestId', 'sourceType'],
  properties: { ...changes, requestId: uuid, sourceType, referenceAssetIds, generationInput: layout, conceptJobId: uuid },
} as const;
const patch = { ...base, required: ['revision'], minProperties: 2, properties: { ...changes, revision } } as const;
const date = { type: 'string', format: 'date-time' } as const;
const snapshot = { anyOf: [layout, { type: 'null' }] } as const;
const draft = {
  ...base,
  required: [
    'designId',
    'productSystemId',
    'revision',
    'name',
    'sourceType',
    'layout',
    'draft',
    'referenceAssetIds',
    'generationInput',
    'conceptJobId',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    designId: uuid,
    productSystemId: uuid,
    revision,
    name: { type: ['string', 'null'] },
    sourceType,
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
function identity(request: FastifyRequest) {
  if (request.headers['x-design-browser'] !== '1')
    throw Object.assign(new Error('Browser header required'), { statusCode: 400, reason: 'DESIGN_BROWSER_REQUIRED' });
  const cookies = Object.fromEntries((request.headers.cookie ?? '').split(';').map(part => part.trim().split('=')));
  return { browser: cookies.booth_design_browser, guest: cookies.booth_design_guest, userId: optionalClientUserId(request) };
}
export async function registerDraftRoutes(app: FastifyInstance, pool: pg.Pool, redis: Redis, secure: boolean) {
  const routes = app.withTypeProvider<TypeProvider>();
  const path = '/design/drafts';
  const write = { bodyLimit: 8 * 1024 * 1024, preHandler: rateLimit(redis, 'designDraftWrite', 'designDraftGuest') };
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
      return { code: 0, data: await getDraft(pool, identity(request)) } as const;
    },
  );
  routes.get(path + '/:designId', { schema: { tags, params: designParams, response } }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { code: 0, data: (await getDraft(pool, identity(request), request.params.designId))! } as const;
  });
  routes.post(
    path,
    { ...write, schema: { tags, body: create, response } },
    async request => ({ code: 0, data: await createDraft(pool, identity(request), request.body) }) as const,
  );
  routes.patch(
    path + '/:designId',
    { ...write, schema: { tags, params: designParams, body: patch, response } },
    async request => ({ code: 0, data: await patchDraft(pool, identity(request), request.params.designId, request.body) }) as const,
  );
}
