import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { createStorage } from '../../../../infra/storage.js';
import type { TypeProvider } from '../../../type-provider.js';
import { successResponse } from '../../../schemas.js';
import { listAdminConceptJobs, getAdminConceptJobDetail } from '../../../../modules/design/concepts/service.js';

type ConceptStorage = Pick<ReturnType<typeof createStorage>, 'putBuffer' | 'deleteObject' | 'signDownload' | 'getBuffer'>;

const tags = ['admin-design'];
const idParams = { type: 'object', required: ['conceptJobId'], properties: { conceptJobId: { type: 'string', format: 'uuid' } } } as const;

export async function registerAdminBoothDesignRoutes(app: FastifyInstance, pool: pg.Pool, storage: ConceptStorage) {
  const routes = app.withTypeProvider<TypeProvider>();

  const string = { type: 'string' } as const;
  routes.get(
    '/design/concept-jobs',
    {
      config: { permissions: ['design-concepts.read'] },
      schema: {
        tags,
        summary: '最近的展台概念方案任务（不返回图片内容或凭证）',
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: { limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        },
        response: {
          200: successResponse({
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: [
                'jobId',
                'userId',
                'username',
                'nickname',
                'status',
                'input',
                'createdAt',
                'requestedCount',
                'usableCount',
                'unitCredits',
                'selectedAssetId',
                'creditIssue',
              ],
              properties: {
                jobId: string,
                userId: string,
                username: { anyOf: [string, { type: 'null' }] },
                nickname: { anyOf: [string, { type: 'null' }] },
                status: string,
                requestedCount: { type: 'integer' },
                usableCount: { type: 'integer' },
                unitCredits: { type: ['integer', 'null'] },
                selectedAssetId: { anyOf: [{ type: 'string', format: 'uuid' }, { type: 'null' }] },
                creditIssue: { anyOf: [string, { type: 'null' }] },
                input: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['area', 'height', 'hasDescription', 'hasReference'],
                  properties: {
                    area: { type: 'number' },
                    height: { type: 'number' },
                    hasDescription: { type: 'boolean' },
                    hasReference: { type: 'boolean' },
                  },
                },
                createdAt: { type: 'string', format: 'date-time' },
              },
            },
          }),
        },
      },
    },
    async request => ({ code: 0, data: await listAdminConceptJobs(pool, request.query.limit ?? 50) }) as const,
  );
  routes.get(
    '/design/concept-jobs/:conceptJobId',
    {
      config: { permissions: ['design-concepts.detail'] },
      schema: {
        tags,
        summary: '概念方案任务详情（含图片预签名 URL，有效期 15 分钟）',
        params: idParams,
        response: {
          200: successResponse({
            type: 'object',
            additionalProperties: false,
            required: [
              'jobId',
              'status',
              'mode',
              'input',
              'directions',
              'results',
              'selected',
              'selectedAssetId',
              'createdAt',
              'completedAt',
            ],
            properties: {
              jobId: { type: 'string' },
              status: { type: 'string' },
              mode: { type: 'string', enum: ['generated'] },
              input: {
                type: 'object',
                additionalProperties: false,
                required: ['area', 'height', 'description'],
                properties: {
                  area: { type: 'number' },
                  height: { type: 'number' },
                  round: { type: 'integer' },
                  description: { type: 'string' },
                  width: { type: 'number' },
                  depth: { type: 'number' },
                  referenceAssetId: { type: 'string' },
                },
              },
              directions: {
                type: 'array',
                minItems: 3,
                maxItems: 3,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['index', 'status', 'reason', 'imageUrl', 'theme'],
                  properties: {
                    index: { type: 'integer' },
                    status: { type: 'string', enum: ['pending', 'submitting', 'generated', 'succeeded', 'failed'] },
                    reason: { anyOf: [{ type: 'string' }, { type: 'null' }] },
                    imageUrl: { anyOf: [{ type: 'string' }, { type: 'null' }] },
                    theme: { anyOf: [{ type: 'string' }, { type: 'null' }] },
                  },
                },
              },
              results: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['index', 'imageUrl', 'theme'],
                  properties: {
                    index: { type: 'integer' },
                    imageUrl: { type: 'string' },
                    theme: { type: 'string' },
                  },
                },
              },
              selected: {
                anyOf: [
                  {
                    type: 'object',
                    additionalProperties: false,
                    required: ['round', 'index'],
                    properties: { round: { type: 'integer' }, index: { type: 'integer' } },
                  },
                  { type: 'null' },
                ],
              },
              selectedAssetId: { anyOf: [{ type: 'string', format: 'uuid' }, { type: 'null' }] },
              createdAt: { type: 'string', format: 'date-time' },
              completedAt: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
            },
          }),
        },
      },
    },
    async request => ({ code: 0, data: await getAdminConceptJobDetail(pool, storage, request.params.conceptJobId) }) as const,
  );
}
