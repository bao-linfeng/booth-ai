import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { createStorage } from '../../../../infra/storage.js';
import type { TypeProvider } from '../../../type-provider.js';
import { adminUserId } from '../../../authentication.js';
import { nullDataResponse, successResponse } from '../../../schemas.js';
import { readUploadedFile } from '../../../uploads.js';
import {
  deleteDesignRendererAsset,
  listDesignRendererAssets,
  replaceDesignRendererAsset,
  type DesignRendererAssetCategory,
} from '../../../../modules/design/renderer-assets/service.js';

const tags = ['admin-design'];
const assetSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['key', 'category', 'filename', 'byteSize', 'updatedAt'],
  properties: {
    key: { type: 'string' },
    category: { type: 'string', enum: ['scene', 'parts-library', 'stl'] },
    filename: { type: 'string' },
    byteSize: { type: 'integer' },
    updatedAt: { type: 'string' },
  },
} as const;
const keyParams = {
  type: 'object',
  additionalProperties: false,
  required: ['key'],
  properties: { key: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9][A-Za-z0-9:_-]*$' } },
} as const;
const maxUploadBytes = 50 * 1024 * 1024;

function categoryForKey(key: string): DesignRendererAssetCategory {
  if (key === 'scene') return 'scene';
  if (key === 'parts-library') return 'parts-library';
  if (/^stl:[A-Za-z0-9_-]+$/.test(key)) return 'stl';
  throw Object.assign(new Error('设计渲染资源标识无效'), { statusCode: 400, reason: 'REQUEST_ERROR' });
}

export async function registerAdminDesignRendererAssetRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  storage: ReturnType<typeof createStorage>,
): Promise<void> {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    '/design/renderer-assets',
    {
      config: { permissions: ['design-renderer-assets.read'] },
      schema: { tags, response: { 200: successResponse({ type: 'array', items: assetSchema }) } },
    },
    async () => ({ code: 0, data: await listDesignRendererAssets(pool) }) as const,
  );

  routes.put<{ Params: { key: string } }>(
    '/design/renderer-assets/:key',
    {
      bodyLimit: maxUploadBytes,
      config: { permissions: ['design-renderer-assets.upload'] },
      schema: { tags, params: keyParams, response: { 200: successResponse(assetSchema) } },
    },
    async request => {
      const key = request.params.key;
      const category = categoryForKey(key);
      let file: Buffer | undefined;
      let filename = '';
      for await (const part of request.parts({ limits: { fileSize: maxUploadBytes, files: 1 } })) {
        if (part.type !== 'file') continue;
        filename = part.filename;
        file = await readUploadedFile(part);
      }
      if (!file?.length) throw Object.assign(new Error('请选择资源文件'), { statusCode: 400, reason: 'REQUEST_ERROR' });
      const validName = category === 'stl' ? filename.toLowerCase().endsWith('.stl') : filename.toLowerCase().endsWith('.blend');
      if (!validName)
        throw Object.assign(new Error('场景和零件库必须为 .blend，零件模型必须为 .stl'), { statusCode: 400, reason: 'REQUEST_ERROR' });
      if (category === 'stl' && filename.slice(0, -4).replaceAll('×', 'x') !== key.slice(4)) {
        throw Object.assign(new Error('STL 文件名必须与料号一致'), { statusCode: 400, reason: 'REQUEST_ERROR' });
      }
      return {
        code: 0,
        data: await replaceDesignRendererAsset(pool, storage, { key, category, filename, buffer: file, adminId: adminUserId(request) }),
      } as const;
    },
  );

  routes.delete(
    '/design/renderer-assets/:key',
    {
      config: { permissions: ['design-renderer-assets.delete'] },
      schema: { tags, params: keyParams, response: { 200: nullDataResponse } },
    },
    async request => {
      await deleteDesignRendererAsset(pool, storage, request.params.key);
      return { code: 0, data: null } as const;
    },
  );
}
