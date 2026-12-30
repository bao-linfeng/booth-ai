import type { TypeProvider } from '../../type-provider.js';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import { requirementSchema } from '../../../modules/match/domain.js';
import { customRequestReceiptSchema, quoteSchema } from '../quote-requests/schema.js';
import { text } from '../../../modules/projects/schema.js';
import { optionalClientUserId } from '../../authentication.js';
import { rateLimit } from '../../rate-limits.js';
import { requestMessageLocale } from '../../locale.js';
import { successResponse } from '../../schemas.js';
import { createCustomProject } from '../../../modules/projects/service.js';
import { resolveVisitor } from '../../../modules/customer-service/visitors.js';
import { visitorToken } from '../customer-service/visitor-cookie.js';

function omit<T extends object, K extends keyof T>(value: T, keys: readonly K[]): Omit<T, K> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key as K))) as Omit<T, K>;
}

// 人工需求沿用询价的联系与展会字段，去掉方案、物料修订与主题选择
const customRequestSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'requestKey',
    'entryPoint',
    'exhibition',
    'scopeCodes',
    'materialBudget',
    'customerType',
    'contact',
    'originalDescription',
    'confirmedRequirements',
  ],
  properties: {
    ...omit(quoteSchema.properties, [
      'schemeCode',
      'schemeRevision',
      'bomRevision',
      'drawingRevision',
      'artworkRevision',
      'artworkJobId',
      'themeSelection',
      'requirementContext',
    ]),
    originalDescription: text(5000, 1),
    parsedRequirements: requirementSchema,
    confirmedRequirements: requirementSchema,
    unresolvedQuestions: { type: 'array', maxItems: 30, items: text(1000, 1) },
  },
} as const;

export async function registerClientCustomRequestRoutes(app: FastifyInstance, pool: pg.Pool, redis: Redis): Promise<void> {
  app.withTypeProvider<TypeProvider>().post(
    '/custom-requests',
    {
      preHandler: rateLimit(redis, 'manual', 'anonymousProject'),
      schema: {
        tags: ['client-custom-requests'],
        body: customRequestSchema,
        response: { '2xx': successResponse(customRequestReceiptSchema) },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const userId = optionalClientUserId(request);
      const visitorId = userId ? null : await resolveVisitor(pool, visitorToken(request));
      const result = await createCustomProject(pool, userId, request.body, requestMessageLocale(request), visitorId);
      return reply.code(result.replayed ? 200 : 201).send({ code: 0, data: result.receipt });
    },
  );
}
