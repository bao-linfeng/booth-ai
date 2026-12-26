import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { TypeProvider } from '../../type-provider.js';
import { successResponse } from '../../schemas.js';
import { adminUserId } from '../../authentication.js';
import { requireAdminPermission } from '../authorization.js';
import { commitBulk, previewBulk, listBulkFailures, type BulkAction } from '../../../modules/schemes/bulk.js';

const text = { type: 'string' } as const;
const strings = { type: 'array', items: text } as const;
const value = { type: 'string', minLength: 1, maxLength: 200, pattern: '\\S' } as const;
const data = {
  type: 'object',
  additionalProperties: false,
  required: ['batchId', 'rows'],
  properties: {
    batchId: text,
    rows: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['code', 'published', 'errors', 'before', 'after'],
        properties: { code: text, published: { type: 'boolean' }, errors: strings, before: strings, after: strings },
      },
    },
  },
} as const;
const config = { permissions: ['schemes.read'] } as const;
const schema = { tags: ['admin-schemes'], response: { 200: successResponse(data) } };
function authorize(request: FastifyRequest) {
  return (action: BulkAction) => {
    requireAdminPermission(
      request,
      action === 'tags'
        ? 'schemes.update'
        : action === 'publish'
          ? 'schemes.publish'
          : action === 'check'
            ? 'schemes.readiness'
            : 'schemes.unpublish',
    );
  };
}

export function registerSchemeBulkRoutes(app: FastifyInstance, pool: pg.Pool) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.post(
    '/schemes/bulk/preview',
    {
      config,
      schema: {
        ...schema,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['codes', 'action'],
          properties: {
            codes: { type: 'array', minItems: 1, maxItems: 100, uniqueItems: true, items: value },
            action: { type: 'string', enum: ['check', 'tags', 'publish', 'unpublish'] },
            mode: { type: 'string', enum: ['append', 'remove', 'replace'] },
            field: { type: 'string', enum: ['industryIds', 'zoneIds', 'featureIds', 'keywords'] },
            values: { type: 'array', maxItems: 100, items: value },
          },
        } as const,
      },
    },
    async request => ({ code: 0, data: await previewBulk(pool, adminUserId(request), request.body, authorize(request)) }) as const,
  );
  routes.post(
    '/schemes/bulk/commit',
    {
      config,
      schema: {
        ...schema,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['batchId', 'reason'],
          properties: { batchId: { type: 'string', format: 'uuid' }, reason: { ...value, maxLength: 500 } },
        } as const,
      },
    },
    async request =>
      ({
        code: 0,
        data: await commitBulk(pool, adminUserId(request), request.body.batchId, request.body.reason.trim(), authorize(request)),
      }) as const,
  );
  routes.get(
    '/schemes/bulk/failures',
    {
      config,
      schema: {
        tags: schema.tags,
        response: {
          200: successResponse({
            type: 'object',
            additionalProperties: false,
            required: ['items'],
            properties: {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['batchId', 'action', 'reason', 'code', 'errors', 'createdAt'],
                  properties: { batchId: text, action: text, reason: text, code: text, errors: strings, createdAt: text },
                },
              },
            },
          } as const),
        },
      },
    },
    async request => ({ code: 0, data: await listBulkFailures(pool, adminUserId(request)) }) as const,
  );
}
