import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { TypeProvider } from '../../type-provider.js';
import type { createStorage } from '../../../infra/storage.js';
import { successResponse } from '../../schemas.js';
import { domainError } from '../../../lib/errors.js';
import { signImage, loadRenditions } from '../../../modules/media/links.js';
import { artworkFiles } from '../../../modules/generation/artwork/queries.js';
import { DIRECTIONS } from '../../../modules/generation/artwork/types.js';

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
      const where: string[] = [];
      const values: unknown[] = [];
      if (userId) {
        values.push(userId);
        where.push(`j.user_id = $${values.length}`);
      }
      if (status) {
        values.push(status);
        where.push(`j.status = $${values.length}`);
      }
      if (schemeCode) {
        values.push(schemeCode);
        where.push(`j.scheme_code = $${values.length}`);
      }
      const condition = where.length ? ` WHERE ${where.join(' AND ')}` : '';
      // canvas_artwork has no scheme_code – treat schemeCode filter as artwork-only when provided
      const canvasCondition = (() => {
        const parts: string[] = [];
        if (userId) parts.push(`j.user_id = $1`);
        if (status) parts.push(`j.status = $${userId ? 2 : 1}`);
        return parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
      })();
      const canvasValues: unknown[] = [];
      if (userId) canvasValues.push(userId);
      if (status) canvasValues.push(status);
      // Build a unioned count and items query; skip canvas when schemeCode filter is set
      const totalRes = await pool.query<{ total: string }>(
        schemeCode
          ? `SELECT count(*) AS total FROM artwork_jobs j${condition}`
          : `SELECT (SELECT count(*) FROM artwork_jobs j${condition}) + (SELECT count(*) FROM canvas_artwork_jobs j${canvasCondition}) AS total`,
        values,
      );
      const artworkRows = await pool.query<{
        jobId: string;
        userId: string;
        userEmail: string | null;
        purpose: string;
        schemeCode: string | null;
        status: string;
        deliveryStatus: string;
        unitCredits: number | null;
        createdAt: Date;
        completedAt: Date | null;
      }>(
        `SELECT j.id AS "jobId", j.user_id AS "userId", u.email AS "userEmail", 'artwork' AS purpose,
           j.scheme_code AS "schemeCode",
           j.status, j.delivery_status AS "deliveryStatus", j.unit_credits AS "unitCredits",
           j.created_at AS "createdAt", j.completed_at AS "completedAt"
         FROM artwork_jobs j LEFT JOIN users u ON u.id = j.user_id${condition}`,
        values,
      );
      const canvasRows = schemeCode
        ? { rows: [] }
        : await pool.query<{
            jobId: string;
            userId: string;
            userEmail: string | null;
            purpose: string;
            schemeCode: string | null;
            status: string;
            deliveryStatus: string;
            unitCredits: number | null;
            createdAt: Date;
            completedAt: Date | null;
          }>(
            `SELECT j.id AS "jobId", j.user_id AS "userId", u.email AS "userEmail", 'canvas_artwork' AS purpose,
           NULL AS "schemeCode",
           j.status, j.delivery_status AS "deliveryStatus", j.unit_credits AS "unitCredits",
           j.created_at AS "createdAt", j.completed_at AS "completedAt"
         FROM canvas_artwork_jobs j LEFT JOIN users u ON u.id = j.user_id${canvasCondition}`,
            canvasValues,
          );
      const allRows = [...artworkRows.rows, ...canvasRows.rows]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice((page - 1) * pageSize, page * pageSize);
      return {
        code: 0,
        data: {
          items: allRows.map(r => ({
            ...r,
            createdAt: r.createdAt.toISOString(),
            completedAt: r.completedAt ? r.completedAt.toISOString() : null,
          })),
          total: Number(totalRes.rows[0]?.total ?? 0),
        },
      } as const;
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
              schemeCode: { type: 'string' },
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
      const jobRes = await pool.query<{
        userId: string;
        userEmail: string | null;
        schemeCode: string;
        status: string;
        deliveryStatus: string;
        unitCredits: number | null;
        snapshot: { source?: { objectKey: string; versionId: string } } | null;
        createdAt: Date;
        completedAt: Date | null;
      }>(
        `SELECT j.user_id AS "userId", u.email AS "userEmail", j.scheme_code AS "schemeCode",
           j.status, j.delivery_status AS "deliveryStatus", j.unit_credits AS "unitCredits",
           j.generation_snapshot AS snapshot, j.created_at AS "createdAt", j.completed_at AS "completedAt"
         FROM artwork_jobs j LEFT JOIN users u ON u.id = j.user_id
         WHERE j.id = $1`,
        [jobId],
      );
      const job = jobRes.rows[0];
      if (!job) throw domainError('RESOURCE_NOT_FOUND', 404);

      const files = await artworkFiles(pool, jobId);
      const states = (
        await pool.query<{ direction: string; status: string; reason: string | null }>(
          'SELECT direction, status, reason FROM artwork_job_directions WHERE job_id = $1',
          [jobId],
        )
      ).rows;

      const reference = job.snapshot?.source;
      const versionIds = [...files.map(f => f.versionId), ...(reference ? [reference.versionId] : [])];
      const renditions = await loadRenditions(pool, versionIds);

      const directions = await Promise.all(
        DIRECTIONS.map(async direction => {
          const file = files.find(f => f.direction === direction);
          const state = states.find(s => s.direction === direction);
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
}
