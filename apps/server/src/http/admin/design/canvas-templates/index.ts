import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { TypeProvider } from '../../../type-provider.js';
import { adminUserId } from '../../../authentication.js';
import { domainError } from '../../../../lib/errors.js';
import { successResponse } from '../../../schemas.js';
import {
  createCanvasTemplate,
  getCanvasTemplate,
  listCanvasTemplates,
  updateCanvasTemplate,
} from '../../../../modules/design/canvas-templates/service.js';

const tags = ['admin-design'];
const colorSchema = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' } as const;
const idSchema = {
  type: 'object',
  required: ['templateId'],
  additionalProperties: false,
  properties: { templateId: { type: 'string', format: 'uuid' } },
} as const;
const templateSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'id',
    'key',
    'name',
    'description',
    'paper',
    'ink',
    'accent',
    'marks',
    'sortOrder',
    'enabled',
    'revision',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    id: { type: 'string' },
    key: { type: 'string' },
    name: { type: 'string' },
    description: { type: 'string' },
    paper: colorSchema,
    ink: colorSchema,
    accent: colorSchema,
    marks: colorSchema,
    sortOrder: { type: 'integer' },
    enabled: { type: 'boolean' },
    revision: { type: 'integer' },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
} as const;

export async function registerAdminCanvasTemplateRoutes(app: FastifyInstance, pool: pg.Pool): Promise<void> {
  const routes = app.withTypeProvider<TypeProvider>();

  routes.get(
    '/design/canvas-templates',
    {
      config: { permissions: ['design-canvas-templates.read'] },
      schema: {
        tags,
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            enabled: { type: 'boolean' },
            page: { type: 'integer', minimum: 1 },
            pageSize: { type: 'integer', minimum: 1, maximum: 100 },
          },
        },
        response: {
          200: successResponse({
            type: 'object',
            additionalProperties: false,
            required: ['items', 'total'],
            properties: { items: { type: 'array', items: templateSchema }, total: { type: 'integer' } },
          }),
        },
      },
    },
    async request =>
      ({
        code: 0,
        data: await listCanvasTemplates(pool, {
          enabled: request.query.enabled,
          page: request.query.page ?? 1,
          pageSize: request.query.pageSize ?? 20,
        }),
      }) as const,
  );

  routes.post(
    '/design/canvas-templates',
    {
      config: { permissions: ['design-canvas-templates.create'] },
      schema: {
        tags,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['key', 'name', 'paper', 'ink', 'accent', 'marks'],
          properties: {
            key: { type: 'string', minLength: 1, maxLength: 64 },
            name: { type: 'string', minLength: 1, maxLength: 64 },
            description: { type: 'string', maxLength: 200 },
            paper: colorSchema,
            ink: colorSchema,
            accent: colorSchema,
            marks: colorSchema,
            sortOrder: { type: 'integer', minimum: 0 },
            enabled: { type: 'boolean' },
          },
        },
        response: { 200: successResponse(templateSchema) },
      },
    },
    async request => ({ code: 0, data: await createCanvasTemplate(pool, request.body, adminUserId(request)) }) as const,
  );

  routes.get(
    '/design/canvas-templates/:templateId',
    {
      config: { permissions: ['design-canvas-templates.read'] },
      schema: { tags, params: idSchema, response: { 200: successResponse(templateSchema) } },
    },
    async request => {
      const template = await getCanvasTemplate(pool, request.params.templateId);
      if (!template) throw domainError('RESOURCE_NOT_FOUND', 404);
      return { code: 0, data: template } as const;
    },
  );

  routes.patch(
    '/design/canvas-templates/:templateId',
    {
      config: { permissions: ['design-canvas-templates.update', 'design-canvas-templates.enable', 'design-canvas-templates.disable'] },
      schema: {
        tags,
        params: idSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['expectedRevision'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 64 },
            description: { type: 'string', maxLength: 200 },
            paper: colorSchema,
            ink: colorSchema,
            accent: colorSchema,
            marks: colorSchema,
            sortOrder: { type: 'integer', minimum: 0 },
            enabled: { type: 'boolean' },
            expectedRevision: { type: 'integer', minimum: 1 },
          },
        },
        response: { 200: successResponse(templateSchema) },
      },
    },
    async request =>
      ({ code: 0, data: await updateCanvasTemplate(pool, request.params.templateId, request.body, adminUserId(request)) }) as const,
  );
}
