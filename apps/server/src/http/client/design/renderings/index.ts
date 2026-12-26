import { designBrowser, draftAccess } from '../browser.js';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { createStorage } from '../../../../infra/storage.js';
import { getLatestDesignRendering, saveDesignRendering } from '../../../../modules/design/renderings/renderings.js';
import { clientUserId } from '../../../authentication.js';
import { readUploadedFile } from '../../../uploads.js';
import { designRenderingQuery, designRenderingSchema, designRenderingLatestSchema } from '../../../design/bom-schema.js';
import { rateLimit } from '../../../rate-limits.js';
import { successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';

export function registerClientDesignRenderingsRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redis: Redis,
  storage: ReturnType<typeof createStorage>,
) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.post(
    `/design/renderings`,
    {
      bodyLimit: 63 * 1024 * 1024,
      preHandler: rateLimit(redis, 'designRenderingSave'),
      schema: { tags: ['design'], response: { 200: successResponse(designRenderingSchema) } },
    },
    async (request, reply) => {
      const images: Partial<Record<'front' | 'left' | 'right', Buffer>> = {};
      let designId: string | undefined;
      let designIdSeen = false;
      let revision: number | undefined;
      for await (const part of request.parts({ limits: { fileSize: 20 * 1024 * 1024, files: 3, fields: 2 } })) {
        if (part.type === 'field' && part.fieldname === 'draftRevision') {
          if (
            revision !== undefined ||
            typeof part.value !== 'string' ||
            !/^[1-9]\d{0,9}$/.test(part.value) ||
            Number(part.value) > 2147483647
          )
            throw Object.assign(new Error('草稿版本无效'), { statusCode: 400, reason: 'REQUEST_ERROR' });
          revision = Number(part.value);
          continue;
        }
        if (part.type === 'field' && part.fieldname === 'designId' && typeof part.value === 'string') {
          if (designIdSeen) throw Object.assign(new Error('方案 ID 不能重复'), { statusCode: 400, reason: 'REQUEST_ERROR' });
          designIdSeen = true;
          designId = part.value;
          continue;
        }
        if (part.type !== 'file' || !['front', 'left', 'right'].includes(part.fieldname) || part.mimetype !== 'image/png')
          throw Object.assign(new Error('效果图格式无效'), { statusCode: 400, reason: 'IMAGE_INVALID' });
        if (images[part.fieldname as 'front' | 'left' | 'right'])
          throw Object.assign(new Error('效果图视角不能重复'), { statusCode: 400, reason: 'REQUEST_ERROR' });
        const data = await readUploadedFile(part);
        if (data.length < 8 || !data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
          throw Object.assign(new Error('效果图不是有效 PNG'), { statusCode: 400, reason: 'IMAGE_INVALID' });
        images[part.fieldname as 'front' | 'left' | 'right'] = data;
      }
      if (
        !designId ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(designId) ||
        !images.front ||
        !images.left ||
        !images.right
      )
        throw Object.assign(new Error('请提供方案 ID 和完整的三视图效果图'), { statusCode: 400, reason: 'REQUEST_ERROR' });
      await saveDesignRendering(
        pool,
        storage,
        clientUserId(request),
        designId,
        images as Record<'front' | 'left' | 'right', Buffer>,
        draftAccess(request, revision),
      );
      reply.header('Cache-Control', 'private, no-store');
      return {
        code: 0,
        data: (await getLatestDesignRendering(pool, storage, clientUserId(request), designId, designBrowser(request)))!,
      } as const;
    },
  );
  routes.get(
    `/design/renderings/latest`,
    { schema: { tags: ['design'], querystring: designRenderingQuery, response: { 200: successResponse(designRenderingLatestSchema) } } },
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      return {
        code: 0,
        data: await getLatestDesignRendering(pool, storage, clientUserId(request), request.query.designId, designBrowser(request)),
      } as const;
    },
  );
}
