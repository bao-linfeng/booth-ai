import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { TypeProvider } from '../../type-provider.js';
import type { createStorage } from '../../../infra/storage.js';
import { successResponse } from '../../schemas.js';
import { domainError } from '../../../lib/errors.js';
import { signImage, loadRenditions } from '../../../modules/media/links.js';
import { artworkFiles } from '../../../modules/generation/artwork/queries.js';
import { DIRECTIONS } from '../../../modules/generation/artwork/types.js';
import { getAdminArtworkJob, getAdminCanvasArtworkJob, listAdminArtworkJobs } from '../../../modules/generation/admin-queries.js';

const uuid = { type: 'string', format: 'uuid' } as const;
const directionItem = {
  type: 'object',
  additionalProperties: false,
  required: ['direction', 'status', 'reason'],
  properties: {
    direction: { type: 'string' },
    status: { type: 'string' },
    reason: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    assetId: { type: 'string' },
    width: { type: 'integer' },
    height: { type: 'integer' },
    byteSize: { type: 'number' },
    filename: { type: 'string' },
    previewUrl: { type: 'string' },
  },
} as const;

const summaryItem = {
  type: 'object',
  additionalProperties: false,
  required: [
    'jobId',
    'userId',
    'userEmail',
    'purpose',
    'schemeCode',
    'status',
    'deliveryStatus',
    'unitCredits',
    'createdAt',
    'completedAt',
  ],
  properties: {
    jobId: { type: 'string' },
    userId: { type: 'string' },
    userEmail: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    purpose: { type: 'string', enum: ['scheme_artwork', 'design_background'] },
    schemeCode: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    status: { type: 'string' },
    deliveryStatus: { type: 'string' },
    unitCredits: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
    createdAt: { type: 'string', format: 'date-time' },
    completedAt: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
  },
} as const;

type ArtworkStorage = Pick<ReturnType<typeof createStorage>, 'signDownload'>;

export async function registerAdminArtworkJobRoutes(app: FastifyInstance, pool: pg.Pool, storage: ArtworkStorage): Promise<void> {
  const routes = app.withTypeProvider<TypeProvider>();

  for (const [path, purpose, tag] of [
    ['/scheme-artwork-jobs', 'scheme_artwork', 'admin-scheme-artwork-jobs'],
    ['/design/background-jobs', 'design_background', 'admin-design-background-jobs'],
  ] as const) {
    routes.get(
      path,
      {
        config: { permissions: [purpose === 'scheme_artwork' ? 'scheme-generation-jobs.read' : 'design-backgrounds.read'] },
        schema: {
          tags: [tag],
          summary: purpose === 'scheme_artwork' ? '方案平面素材任务列表' : '设计背景图任务列表',
          querystring: {
            type: 'object',
            additionalProperties: false,
            properties: {
              userId: { type: 'string', format: 'uuid' },
              status: { type: 'string' },
              schemeCode: { type: 'string' },
              page: { type: 'integer', minimum: 1 },
              pageSize: { type: 'integer', minimum: 1, maximum: 100 },
            },
          },
          response: {
            200: successResponse({
              type: 'object',
              additionalProperties: false,
              required: ['items', 'total'],
              properties: { items: { type: 'array', items: summaryItem }, total: { type: 'integer' } },
            }),
          },
        },
      },
      async request => {
        const { userId, status, schemeCode, page = 1, pageSize = 20 } = request.query;
        const result = await listAdminArtworkJobs(pool, { userId, status, schemeCode, purpose, page, pageSize });
        const items = result.items.map(row => ({
          ...row,
          createdAt: row.createdAt.toISOString(),
          completedAt: row.completedAt ? row.completedAt.toISOString() : null,
        }));
        return { code: 0, data: { items, total: result.total } } as const;
      },
    );
  }
  const detailResponse = {
    200: successResponse({
      type: 'object',
      additionalProperties: false,
      required: [
        'jobId',
        'userId',
        'userEmail',
        'schemeCode',
        'status',
        'deliveryStatus',
        'unitCredits',
        'directions',
        'referencePreviewUrl',
        'createdAt',
        'completedAt',
      ],
      properties: {
        jobId: { type: 'string' },
        userId: { type: 'string' },
        userEmail: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        schemeCode: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        prompt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        status: { type: 'string' },
        deliveryStatus: { type: 'string' },
        unitCredits: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
        directions: { type: 'array', items: directionItem },
        referencePreviewUrl: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        createdAt: { type: 'string', format: 'date-time' },
        completedAt: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
      },
    }),
  } as const;
  routes.get(
    '/scheme-artwork-jobs/:artworkJobId',
    {
      config: { permissions: ['scheme-generation-jobs.detail'] },
      schema: {
        tags: ['admin-scheme-artwork-jobs'],
        summary: '方案平面素材任务详情',
        params: { type: 'object', required: ['artworkJobId'], additionalProperties: false, properties: { artworkJobId: uuid } },
        response: detailResponse,
      },
    },
    async request => {
      const { artworkJobId: jobId } = request.params;
      const job = await getAdminArtworkJob(pool, jobId);
      if (!job) throw domainError('RESOURCE_NOT_FOUND', 404);
      const files = await artworkFiles(pool, jobId);

      const reference = job.snapshot?.source;
      const versionIds = [...files.map(f => f.versionId), ...(reference ? [reference.versionId] : [])];
      const renditions = await loadRenditions(pool, versionIds);

      const directions = await Promise.all(
        DIRECTIONS.map(async direction => {
          const file = files.find(f => f.direction === direction);
          const state = job.directions.find(s => s.direction === direction);
          return {
            direction,
            status: state?.status ?? 'pending',
            reason: state?.reason ?? null,
            ...(file
              ? {
                  assetId: file.assetId,
                  width: file.width,
                  height: file.height,
                  byteSize: file.byteSize,
                  filename: file.filename,
                  previewUrl: await signImage(
                    storage,
                    { objectKey: file.objectKey, renditions: renditions.get(file.versionId) },
                    'preview',
                    300,
                  ),
                }
              : {}),
          };
        }),
      );

      return {
        code: 0,
        data: {
          jobId,
          userId: job.userId,
          userEmail: job.userEmail,
          schemeCode: job.schemeCode,
          prompt: null,
          status: job.status,
          deliveryStatus: job.deliveryStatus,
          unitCredits: job.unitCredits,
          directions,
          referencePreviewUrl: reference
            ? await signImage(storage, { objectKey: reference.objectKey, renditions: renditions.get(reference.versionId) }, 'preview', 300)
            : null,
          createdAt: job.createdAt.toISOString(),
          completedAt: job.completedAt ? job.completedAt.toISOString() : null,
        },
      } as const;
    },
  );
  routes.get(
    '/design/background-jobs/:backgroundJobId',
    {
      config: { permissions: ['design-backgrounds.detail'] },
      schema: {
        tags: ['admin-design-background-jobs'],
        summary: '设计背景图任务详情',
        params: { type: 'object', required: ['backgroundJobId'], additionalProperties: false, properties: { backgroundJobId: uuid } },
        response: detailResponse,
      },
    },
    async request => {
      const { backgroundJobId: jobId } = request.params;
      const canvasJob = await getAdminCanvasArtworkJob(pool, jobId);
      if (!canvasJob) throw domainError('RESOURCE_NOT_FOUND', 404);

      const directions = await Promise.all(
        DIRECTIONS.map(async direction => {
          const file = canvasJob.files.find(f => f.direction === direction);
          const state = canvasJob.directions.find(s => s.direction === direction);
          return {
            direction,
            status: state?.status ?? 'pending',
            reason: state?.reason ?? null,
            ...(file
              ? {
                  width: file.widthPx,
                  height: file.heightPx,
                  byteSize: Number(file.byteSize),
                  filename: file.filename,
                  previewUrl: await signImage(
                    storage,
                    {
                      objectKey: file.objectKey,
                      renditions: file.renditions as Parameters<typeof signImage>[1]['renditions'],
                    },
                    'preview',
                    300,
                  ),
                }
              : {}),
          };
        }),
      );

      return {
        code: 0,
        data: {
          jobId,
          userId: canvasJob.userId,
          userEmail: canvasJob.userEmail,
          schemeCode: null,
          prompt: canvasJob.prompt,
          status: canvasJob.status,
          deliveryStatus: canvasJob.deliveryStatus,
          unitCredits: canvasJob.unitCredits,
          directions,
          referencePreviewUrl: null,
          createdAt: canvasJob.createdAt.toISOString(),
          completedAt: canvasJob.completedAt ? canvasJob.completedAt.toISOString() : null,
        },
      } as const;
    },
  );
}
