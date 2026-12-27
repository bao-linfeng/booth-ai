import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import type { Storage } from '../../../modules/projects/design.js';
import { quoteContext, submitDesign } from '../../../modules/design-projects/service.js';
import { recalculateDesignQuote } from '../../../modules/design/records/quote.js';
import { revisionSchema, uuid } from '../../../modules/projects/schema.js';
import { clientUserId } from '../../authentication.js';
import { rateLimit } from '../../rate-limits.js';
import { requestMessageLocale } from '../../locale.js';
import { successResponse } from '../../schemas.js';
import type { TypeProvider } from '../../type-provider.js';
import { quoteSchema, quoteReceiptSchema } from '../quote-requests/schema.js';

const path = '/design/records/:designId/quote-context';
const params = { type: 'object', additionalProperties: false, required: ['designId'], properties: { designId: uuid } } as const;
const response = {
  200: successResponse({
    type: 'object',
    additionalProperties: false,
    required: ['designSnapshot', 'designBomItems', 'issues', 'confirmationToken', 'bomVersionId'],
    properties: {
      designSnapshot: { description: '保存版本、布局、产物及缺失原因' },
      designBomItems: { type: 'array', items: { description: '带来源的转换物料行' } },
      issues: { type: 'array', items: { description: '工程清单校验结果' } },
      confirmationToken: { type: ['string', 'null'] },
      bomVersionId: { type: ['string', 'null'] },
    },
  }),
} as const;
const q = quoteSchema.properties;
const body = {
  type: 'object',
  additionalProperties: false,
  required: [
    'requestKey',
    'designId',
    'expectedRevision',
    'bomVersionId',
    'confirmationToken',
    'confirmed',
    'exhibition',
    'scopeCodes',
    'materialBudget',
    'customerType',
    'contact',
  ],
  properties: {
    requestKey: q.requestKey,
    designId: uuid,
    expectedRevision: revisionSchema,
    bomVersionId: uuid,
    confirmationToken: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    confirmed: { type: 'boolean', const: true },
    exhibition: q.exhibition,
    contact: q.contact,
    scopeCodes: q.scopeCodes,
    scopeNotes: q.scopeNotes,
    materialBudget: q.materialBudget,
    customerType: q.customerType,
    company: q.company,
    notes: q.notes,
  },
} as const;
export async function registerDesignQuotes(app: FastifyInstance, pool: pg.Pool, redis: Redis, storage: Storage) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(path, { preHandler: rateLimit(redis, 'designBomPreview'), schema: { params, response } }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { code: 0, data: await quoteContext(pool, storage, clientUserId(request), request.params.designId) } as const;
  });
  routes.post(
    path + '/recalculate',
    {
      preHandler: rateLimit(redis, 'designBomSave'),
      schema: {
        params,
        response,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['expectedRevision'],
          properties: { expectedRevision: revisionSchema },
        } as const,
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const userId = clientUserId(request);
      await recalculateDesignQuote(pool, userId, request.params.designId, request.body.expectedRevision);
      return { code: 0, data: await quoteContext(pool, storage, userId, request.params.designId) } as const;
    },
  );
  routes.post(
    '/design-quote-requests',
    {
      preHandler: rateLimit(redis, 'quote'),
      schema: {
        body,
        response: {
          '2xx': successResponse({
            ...quoteReceiptSchema,
            properties: { ...quoteReceiptSchema.properties, schemeCode: { type: 'null' } },
          } as const),
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const result = await submitDesign(pool, storage, clientUserId(request), request.body, requestMessageLocale(request));
      return reply.code(result.replayed ? 200 : 201).send({ code: 0, data: result.receipt });
    },
  );
}
