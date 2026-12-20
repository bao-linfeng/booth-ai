import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { createStorage } from '../../../../infra/storage.js';
import type { TypeProvider } from '../../../type-provider.js';
import { adminUserId } from '../../../authentication.js';
import { domainError } from '../../../../lib/errors.js';
import { nullDataResponse, successResponse } from '../../../schemas.js';
import { readUploadedFile } from '../../../uploads.js';
import {
  createFixtureModel,
  deleteFixtureModel,
  getFixtureModel,
  listFixtureModels,
  setBlend,
  setThumbnail,
  updateFixtureModel,
  withThumbnailUrl,
} from '../../../../modules/design/fixtures/service.js';

const tags = ['admin-design'];

const fixtureModelSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'id',
    'groupName',
    'kind',
    'name',
    'widthMm',
    'depthMm',
    'heightMm',
    'enabled',
    'sortOrder',
    'revision',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    id: { type: 'string' },
    groupName: { type: 'string' },
    kind: { type: 'string', enum: ['counter', 'display', 'meeting', 'other'] },
    name: { type: 'string' },
    widthMm: { type: 'integer' },
    depthMm: { type: 'integer' },
    heightMm: { type: 'integer' },
    publisher: { type: 'string' },
    license: { type: 'string' },
    sku: { type: 'string' },
    thumbnailKey: { type: 'string' },
    thumbnailUrl: { type: 'string' },
    blendKey: { type: 'string' },
    enabled: { type: 'boolean' },
    sortOrder: { type: 'integer' },
    revision: { type: 'integer' },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
} as const;

const idParams = {
  type: 'object',
  additionalProperties: false,
  required: ['fixtureId'],
  properties: { fixtureId: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[a-z][a-z0-9-]{0,63}$' } },
} as const;

export async function registerAdminFixtureModelRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  storage: ReturnType<typeof createStorage>,
): Promise<void> {
  const routes = app.withTypeProvider<TypeProvider>();

  routes.get(
    '/design/fixtures',
    {
      config: { permissions: ['design-fixtures.read'] },
      schema: {
        tags,
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            enabled: { type: 'boolean' },
            groupName: { type: 'string', enum: ['通用展具', '公司展具'] },
            page: { type: 'integer', minimum: 1 },
            pageSize: { type: 'integer', minimum: 1, maximum: 100 },
          },
        },
        response: {
          200: successResponse({
            type: 'object',
            additionalProperties: false,
            required: ['items', 'total'],
            properties: { items: { type: 'array', items: fixtureModelSchema }, total: { type: 'integer' } },
          }),
        },
      },
    },
    async request => {
      const list = await listFixtureModels(pool, {
        enabled: request.query.enabled,
        groupName: request.query.groupName,
        page: request.query.page ?? 1,
        pageSize: request.query.pageSize ?? 20,
      });
      return {
        code: 0,
        data: {
          items: await Promise.all(list.items.map(item => withThumbnailUrl(item, storage))),
          total: list.total,
        },
      } as const;
    },
  );

  routes.get(
    '/design/fixtures/:fixtureId',
    {
      config: { permissions: ['design-fixtures.read'] },
      schema: { tags, params: idParams, response: { 200: successResponse(fixtureModelSchema) } },
    },
    async request => {
      const model = await getFixtureModel(pool, request.params.fixtureId);
      if (!model) throw domainError('RESOURCE_NOT_FOUND', 404);
      return { code: 0, data: await withThumbnailUrl(model, storage) } as const;
    },
  );

  routes.post(
    '/design/fixtures',
    {
      config: { permissions: ['design-fixtures.create'] },
      schema: {
        tags,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'groupName', 'kind', 'name', 'widthMm', 'depthMm', 'heightMm'],
          properties: {
            id: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[a-z][a-z0-9-]{0,63}$' },
            groupName: { type: 'string', enum: ['通用展具', '公司展具'] },
            kind: { type: 'string', enum: ['counter', 'display', 'meeting', 'other'] },
            name: { type: 'string', minLength: 1, maxLength: 80 },
            widthMm: { type: 'integer', minimum: 1 },
            depthMm: { type: 'integer', minimum: 1 },
            heightMm: { type: 'integer', minimum: 1 },
            publisher: { type: 'string', maxLength: 120 },
            license: { type: 'string', maxLength: 60 },
            sku: { type: 'string', maxLength: 64 },
          },
        },
        response: { 200: successResponse(fixtureModelSchema) },
      },
    },
    async request => ({ code: 0, data: await createFixtureModel(pool, request.body, adminUserId(request)) }) as const,
  );

  routes.patch(
    '/design/fixtures/:fixtureId',
    {
      config: { permissions: ['design-fixtures.update'] },
      schema: {
        tags,
        params: idParams,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['expectedRevision'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 80 },
            widthMm: { type: 'integer', minimum: 1 },
            depthMm: { type: 'integer', minimum: 1 },
            heightMm: { type: 'integer', minimum: 1 },
            publisher: { type: ['string', 'null'], maxLength: 120 },
            license: { type: ['string', 'null'], maxLength: 60 },
            sku: { type: ['string', 'null'], maxLength: 64 },
            enabled: { type: 'boolean' },
            sortOrder: { type: 'integer', minimum: 0 },
            expectedRevision: { type: 'integer', minimum: 1 },
          },
        },
        response: { 200: successResponse(fixtureModelSchema) },
      },
    },
    async request =>
      ({ code: 0, data: await updateFixtureModel(pool, request.params.fixtureId, request.body, adminUserId(request)) }) as const,
  );

  routes.delete(
    '/design/fixtures/:fixtureId',
    {
      config: { permissions: ['design-fixtures.delete'] },
      schema: { tags, params: idParams, response: { 200: nullDataResponse } },
    },
    async request => {
      await deleteFixtureModel(pool, storage, request.params.fixtureId);
      return { code: 0, data: null } as const;
    },
  );

  app.put<{ Params: { fixtureId: string } }>(
    '/design/fixtures/:fixtureId/thumbnail',
    {
      bodyLimit: 2 * 1024 * 1024,
      config: { permissions: ['design-fixtures.upload-thumbnail'] },
      schema: { tags, params: idParams, response: { 200: successResponse(fixtureModelSchema) } },
    },
    async request => {
      let file: Buffer | undefined;
      let mimeType = 'image/webp';
      for await (const part of request.parts({ limits: { fileSize: 2 * 1024 * 1024, files: 1 } })) {
        if (part.type === 'file') {
          const allowed = ['image/webp', 'image/png', 'image/jpeg'];
          if (!allowed.includes(part.mimetype))
            throw Object.assign(new Error('缩略图格式无效，仅接受 webp/png/jpeg'), { statusCode: 400, reason: 'REQUEST_ERROR' });
          mimeType = part.mimetype;
          file = await readUploadedFile(part);
        }
      }
      if (!file?.length) throw Object.assign(new Error('请上传缩略图文件'), { statusCode: 400, reason: 'REQUEST_ERROR' });
      const updated = await setThumbnail(pool, storage, request.params.fixtureId, file, mimeType);
      return { code: 0, data: await withThumbnailUrl(updated, storage) } as const;
    },
  );

  app.put<{ Params: { fixtureId: string } }>(
    '/design/fixtures/:fixtureId/blend',
    {
      bodyLimit: 20 * 1024 * 1024,
      config: { permissions: ['design-fixtures.upload-blend'] },
      schema: { tags, params: idParams, response: { 200: successResponse(fixtureModelSchema) } },
    },
    async request => {
      let file: Buffer | undefined;
      for await (const part of request.parts({ limits: { fileSize: 20 * 1024 * 1024, files: 1 } })) {
        if (part.type === 'file') {
          const allowed = ['application/x-blender', 'application/octet-stream', ''];
          if (allowed.length && !allowed.includes(part.mimetype) && part.mimetype !== '')
            throw Object.assign(new Error('模型文件格式无效，仅接受 .blend 文件'), { statusCode: 400, reason: 'REQUEST_ERROR' });
          file = await readUploadedFile(part);
        }
      }
      if (!file?.length) throw Object.assign(new Error('请上传 .blend 模型文件'), { statusCode: 400, reason: 'REQUEST_ERROR' });
      return { code: 0, data: await setBlend(pool, storage, request.params.fixtureId, file) } as const;
    },
  );
}
