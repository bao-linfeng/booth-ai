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

const tags = ['admin-artwork-jobs'];
const idParams = {
  type: 'object',
  required: ['jobId'],
  additionalProperties: false,
  properties: { jobId: { type: 'string', format: 'uuid' } },
} as const;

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
    purpose: { type: 'string' },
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

  routes.get(
    '/artwork-jobs',
    {
      config: { permissions: ['generation.read'] },
      schema: {
        tags,
        summary: '画稿生成任务列表',
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            userId: { type: 'string', format: 'uuid' },
            status: { type: 'string' },
            schemeCode: { type: 'string' },
            purpose: { type: 'string', enum: ['artwork', 'canvas_artwork'] },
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
      const { userId, status, schemeCode, purpose, page = 1, pageSize = 20 } = request.query;
      const result = await listAdminArtworkJobs(pool, { userId, status, schemeCode, purpose, page, pageSize });
      const items = result.items.map(row => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
        completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      }));
      return { code: 0, data: { items, total: result.total } } as const;
    },
  );

  routes.get(
    '/artwork-jobs/:jobId',
    {
      config: { permissions: ['generation.detail'] },
      schema: {
        tags,
        summary: '画稿生成任务详情（含预签名 URL，有效期 15 分钟）',
        params: idParams,
        response: {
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
        },
      },
    },
    async request => {
      const { jobId } = request.params;

      // ── 先查 artwork_jobs ──────────────────────────────────────────────────
      const job = await getAdminArtworkJob(pool, jobId);

      if (job) {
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
              ? await signImage(
                  storage,
                  { objectKey: reference.objectKey, renditions: renditions.get(reference.versionId) },
                  'preview',
                  300,
                )
              : null,
            createdAt: job.createdAt.toISOString(),
            completedAt: job.completedAt ? job.completedAt.toISOString() : null,
          },
        } as const;
      }

      // ── 再查 canvas_artwork_jobs ───────────────────────────────────────────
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
