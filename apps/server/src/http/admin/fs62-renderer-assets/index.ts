import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { createStorage } from '../../../infra/storage.js';
import type { TypeProvider } from '../../type-provider.js';
import { adminUserId } from '../../authentication.js';
import { nullDataResponse, successResponse } from '../../schemas.js';
import { readUploadedFile } from '../../uploads.js';
import {
  deleteFs62RendererAsset,
  listFs62RendererAssets,
  replaceFs62RendererAsset,
  type Fs62RendererAssetCategory,
} from '../../../modules/fs62-renderer-assets/service.js';

const tags = ['admin-fs62-renderer-assets'];
const assetSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['key', 'category', 'fileName', 'sizeBytes', 'updatedAt'],
  properties: {
    key: { type: 'string' },
    category: { type: 'string', enum: ['scene', 'parts-library', 'stl'] },
    fileName: { type: 'string' },
    sizeBytes: { type: 'integer' },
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

function categoryForKey(key: string): Fs62RendererAssetCategory {
  if (key === 'scene') return 'scene';
  if (key === 'parts-library') return 'parts-library';
  if (/^stl:[A-Za-z0-9_-]+$/.test(key)) return 'stl';
  throw Object.assign(new Error('FS62 渲染资源标识无效'), { statusCode: 400, reason: 'REQUEST_ERROR' });
}

export async function registerAdminFs62RendererAssetRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  storage: ReturnType<typeof createStorage>,
): Promise<void> {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    '/fs62-renderer-assets',
    {
      config: { permissions: ['fs62-renderer-assets.read'] },
      schema: { tags, response: { 200: successResponse({ type: 'array', items: assetSchema }) } },
    },
    async () => ({ code: 0, data: await listFs62RendererAssets(pool) }) as const,
  );

  routes.put<{ Params: { key: string } }>(
    '/fs62-renderer-assets/:key',
    {
      bodyLimit: maxUploadBytes,
      config: { permissions: ['fs62-renderer-assets.upload'] },
      schema: { tags, params: keyParams, response: { 200: successResponse(assetSchema) } },
    },
    async request => {
      const key = request.params.key;
      const category = categoryForKey(key);
      let file: Buffer | undefined;
      let fileName = '';
      for await (const part of request.parts({ limits: { fileSize: maxUploadBytes, files: 1 } })) {
        if (part.type !== 'file') continue;
        fileName = part.filename;
        file = await readUploadedFile(part);
      }
      if (!file?.length) throw Object.assign(new Error('请选择资源文件'), { statusCode: 400, reason: 'REQUEST_ERROR' });
      const validName = category === 'stl' ? fileName.toLowerCase().endsWith('.stl') : fileName.toLowerCase().endsWith('.blend');
      if (!validName)
        throw Object.assign(new Error('场景和零件库必须为 .blend，零件模型必须为 .stl'), { statusCode: 400, reason: 'REQUEST_ERROR' });
      if (category === 'stl' && fileName.slice(0, -4).replaceAll('×', 'x') !== key.slice(4)) {
        throw Object.assign(new Error('STL 文件名必须与料号一致'), { statusCode: 400, reason: 'REQUEST_ERROR' });
      }
      return {
        code: 0,
        data: await replaceFs62RendererAsset(pool, storage, { key, category, fileName, buffer: file, adminId: adminUserId(request) }),
      } as const;
    },
  );

  routes.delete(
    '/fs62-renderer-assets/:key',
    {
      config: { permissions: ['fs62-renderer-assets.delete'] },
      schema: { tags, params: keyParams, response: { 200: nullDataResponse } },
    },
    async request => {
      await deleteFs62RendererAsset(pool, storage, request.params.key);
      return { code: 0, data: null } as const;
    },
  );
}
