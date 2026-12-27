import type { FastifyInstance } from 'fastify';
import { confirmTemplate, getDesignTemplateSummary } from '../../../modules/design-promotion/derivation.js';
import type { TypeProvider } from '../../type-provider.js';
import type pg from 'pg';
import type { createStorage } from '../../../infra/storage.js';
import { assetPermissionGroups } from '../../../modules/identity/permissions.js';
import { registerSchemeBulkRoutes } from './bulk.js';
import { schemeHistory } from '../../../modules/schemes/history.js';
import { maintenanceStatuses, quickFilters } from '../../../modules/schemes/list.js';
import { hasAdminPermission, requireAdminPermission } from '../authorization.js';
import { adminUserId, requirePrincipal } from '../../authentication.js';
import {
  copyDraft,
  setArchived,
  createScheme,
  deleteScheme,
  getSchemeDeletionImpact,
  listSchemes,
  schemeFormOptions,
  updateScheme,
  type ListSchemesOptions,
} from '../../../modules/schemes/service.js';
import { nullDataResponse, pageSchema, successResponse } from '../../schemas.js';

const nullableString = { type: ['string', 'null'] } as const;
const nullableNumber = { type: ['number', 'null'] } as const;
const nullableStringArray = { type: ['array', 'null'], items: { type: 'string' } } as const;
const dictionaryId = { type: ['string', 'null'], format: 'uuid' } as const;
const dictionaryIds = { type: 'array', uniqueItems: true, items: { type: 'string', format: 'uuid' } } as const;
const schemeProperties = {
  code: { type: 'string', minLength: 1, maxLength: 200 },
  name: { type: 'string', minLength: 1, maxLength: 500 },
  parentCode: nullableString,
  lengthMm: { type: ['integer', 'null'], minimum: 1 },
  widthMm: { type: ['integer', 'null'], minimum: 1 },
  heightMm: { type: ['integer', 'null'], minimum: 1 },
  areaM2: nullableNumber,
  openingCount: { type: ['integer', 'null'], minimum: 0 },
  productSystemId: dictionaryId,
  styleId: dictionaryId,
  industryIds: dictionaryIds,
  budgetTierId: dictionaryId,
  zoneIds: dictionaryIds,
  featureIds: dictionaryIds,
  description: nullableString,
  keywords: nullableStringArray,
  source: nullableString,
  visualTheme: nullableString,
  notes: nullableString,
} as const;

const updateProperties = {
  name: { type: 'string', minLength: 1, maxLength: 500 },
  parentCode: nullableString,
  lengthMm: schemeProperties.lengthMm,
  widthMm: schemeProperties.widthMm,
  heightMm: schemeProperties.heightMm,
  areaM2: nullableNumber,
  openingCount: { type: ['integer', 'null'], minimum: 0 },
  productSystemId: dictionaryId,
  styleId: dictionaryId,
  industryIds: dictionaryIds,
  budgetTierId: dictionaryId,
  zoneIds: dictionaryIds,
  featureIds: dictionaryIds,
  description: nullableString,
  keywords: nullableStringArray,
  source: nullableString,
  visualTheme: nullableString,
  notes: nullableString,
  editRevision: { type: 'integer', minimum: 1 },
} as const;

const codeParamsSchema = {
  type: 'object',
  required: ['code'],
  additionalProperties: false,
  properties: { code: { type: 'string', minLength: 1 } },
} as const;

const assetTypes = Object.keys(assetPermissionGroups) as (keyof typeof assetPermissionGroups)[];
const dateTime = { type: 'string', format: 'date-time' } as const;
const size = { type: 'integer', minimum: 1, maximum: 2147483647 } as const;
const listQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    archived: { type: 'boolean' },
    lengthMm: size,
    widthMm: size,
    heightMm: size,
    minAreaM2: { type: 'number', minimum: 0 },
    maxAreaM2: { type: 'number', minimum: 0 },
    createdFrom: dateTime,
    createdTo: dateTime,
    updatedFrom: dateTime,
    updatedTo: dateTime,
    missingAsset: { type: 'string', enum: assetTypes },
    bomStatus: { type: 'string', enum: ['missing', 'pending_verification', 'verified', 'rejected'] },
    canPublish: { type: 'boolean' },
    maintenanceStatus: { type: 'string', enum: maintenanceStatuses },
    quickFilter: { type: 'string', enum: quickFilters },
    page: { type: 'integer', minimum: 1 },
    pageSize: { type: 'integer', minimum: 1, maximum: 100 },
    keyword: { type: 'string', minLength: 1 },
    code: { type: 'string', minLength: 1 },
    name: { type: 'string', minLength: 1 },
    styleId: { type: 'string', format: 'uuid' },
    industryId: { type: 'string', format: 'uuid' },
    productSystemId: { type: 'string', format: 'uuid' },
    publishStatus: { type: 'string', enum: ['draft', 'published', 'unpublished'] },
    verificationStatus: { type: 'string', enum: ['unverified', 'verified', 'failed'] },
    openingCount: { type: 'integer', minimum: 1, maximum: 4 },
    budgetTierId: { type: 'string', format: 'uuid' },
    zoneIds: { type: 'array', items: { type: 'string', format: 'uuid' }, uniqueItems: true },
    featureIds: { type: 'array', items: { type: 'string', format: 'uuid' }, uniqueItems: true },
    parentCode: { type: 'string', minLength: 1 },
    sortBy: { type: 'string', enum: ['updatedAt', 'createdAt'] },
    sortOrder: { type: 'string', enum: ['asc', 'desc'] },
  },
} as const;

const string = { type: 'string' } as const;
const strings = { type: 'array', items: string } as const;
const nullableInteger = { type: ['integer', 'null'] } as const;
const schemeSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'id',
    'code',
    'name',
    'parentCode',
    'lengthMm',
    'widthMm',
    'heightMm',
    'areaM2',
    'openingCount',
    'productSystemId',
    'styleId',
    'industryIds',
    'budgetTierId',
    'zoneIds',
    'featureIds',
    'description',
    'keywords',
    'source',
    'visualTheme',
    'publishStatus',
    'verificationStatus',
    'notes',
    'editRevision',
    'createdBy',
    'updatedBy',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    id: string,
    code: string,
    name: string,
    parentCode: nullableString,
    lengthMm: nullableInteger,
    widthMm: nullableInteger,
    heightMm: nullableInteger,
    areaM2: { ...nullableString, description: '面积（平方米），以字符串返回避免精度丢失' },
    openingCount: nullableInteger,
    productSystemId: nullableString,
    styleId: nullableString,
    industryIds: strings,
    budgetTierId: nullableString,
    zoneIds: strings,
    featureIds: strings,
    description: nullableString,
    keywords: { type: ['array', 'null'], items: string },
    source: nullableString,
    visualTheme: nullableString,
    publishStatus: string,
    verificationStatus: string,
    notes: nullableString,
    archived: { type: 'boolean' },
    editRevision: { type: 'integer' },
    createdBy: nullableString,
    updatedBy: nullableString,
    createdAt: string,
    updatedAt: string,
  },
} as const;
const optionItem = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'label', 'itemValue'],
  properties: { id: string, label: string, itemValue: string },
} as const;
const schemeResponse = { 200: successResponse(schemeSchema) } as const;

const nullableBoolean = { type: ['boolean', 'null'] } as const;
const detailSchema = {
  ...schemeSchema,
  properties: {
    ...schemeSchema.properties,
    designTemplate: {
      type: ['object', 'null'],
      additionalProperties: false,
      properties: {
        revision: { type: 'integer' },
        schemaVersion: { type: 'integer' },
        status: { type: 'string', enum: ['confirmed', 'pending', 'incompatible'] },
        schemeRevision: { type: 'integer' },
        sourceDesignId: nullableString,
        sourceDesignRevision: { type: 'integer' },
        mode: { type: 'string', enum: ['structure', 'full'] },
        contentHash: string,
        createdBy: string,
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    assetCounts: { type: ['object', 'null'], additionalProperties: { type: 'integer' } },
    latestReview: {
      type: ['object', 'null'],
      properties: { phase: string, decision: string, schemeRevision: { type: 'integer' }, createdAt: string, notes: nullableString },
    },
    lastUnpublishReason: nullableString,
    coverUrl: nullableString,
    coverFailed: { type: 'boolean' },
    bomStatus: nullableString,
    maintenanceStatus: nullableString,
    canSelect: nullableBoolean,
    canPublish: nullableBoolean,
    blockerCount: nullableInteger,
    blockers: nullableStringArray,
  },
} as const;
const listPage = pageSchema(detailSchema);
const listResponse = {
  ...listPage,
  properties: { ...listPage.properties, counts: { type: 'object', additionalProperties: { type: 'integer' } } },
} as const;
function listOptions(query: Partial<ListSchemesOptions>): ListSchemesOptions {
  return {
    ...query,
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    ...(query.keyword ? { keyword: query.keyword.trim() } : {}),
    ...(query.code ? { code: query.code.trim() } : {}),
    ...(query.name ? { name: query.name.trim() } : {}),
  };
}

export async function registerAdminSchemesRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  storage?: Pick<ReturnType<typeof createStorage>, 'signDownload'>,
): Promise<void> {
  registerSchemeBulkRoutes(app, pool);
  function summaryAccess(permissions: string[]) {
    const assets = assetTypes.filter(type => hasAdminPermission(permissions, `${assetPermissionGroups[type]}.read`));
    return {
      assets,
      bom: hasAdminPermission(permissions, 'scheme-boms.read'),
      readiness: hasAdminPermission(permissions, 'schemes.readiness'),
      reviewNotes: hasAdminPermission(permissions, 'schemes.review'),
      ...(storage && assets.includes('rendering') && hasAdminPermission(permissions, 'assets-renderings.preview')
        ? { signCover: (key: string) => storage.signDownload(key, 900) }
        : {}),
    };
  }
  const routes = app.withTypeProvider<TypeProvider>();
  routes.post(
    '/schemes/:code/copy',
    {
      config: { permissions: ['schemes.create'] },
      schema: {
        tags: ['admin-schemes'],
        params: codeParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['newCode', 'editRevision'],
          properties: { newCode: schemeProperties.code, editRevision: updateProperties.editRevision },
        },
        response: schemeResponse,
      },
    },
    async request => {
      requireAdminPermission(request, 'schemes.read');
      return {
        code: 0,
        data: await copyDraft(pool, adminUserId(request), request.params.code, request.body.newCode, request.body.editRevision),
      } as const;
    },
  );
  routes.post(
    '/schemes/:code/archive',
    {
      config: { permissions: ['schemes.delete'] },
      schema: {
        tags: ['admin-schemes'],
        params: codeParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['archived', 'editRevision'],
          properties: { archived: { type: 'boolean' }, editRevision: updateProperties.editRevision },
        },
        response: schemeResponse,
      },
    },
    async request => {
      requireAdminPermission(request, 'schemes.read');
      return {
        code: 0,
        data: await setArchived(pool, adminUserId(request), request.params.code, request.body.archived, request.body.editRevision),
      } as const;
    },
  );
  routes.get(
    '/schemes/options',
    {
      config: { permissions: ['schemes.read'] },
      schema: {
        tags: ['admin-schemes'],
        response: {
          200: successResponse({
            type: 'object',
            additionalProperties: { type: 'array', items: optionItem },
            description: '按字典编码分组的选项',
          }),
        },
      },
    },
    async () => ({ code: 0, data: await schemeFormOptions(pool) }) as const,
  );
  routes.get(
    '/schemes',
    {
      config: { permissions: ['schemes.read'] },
      schema: { tags: ['admin-schemes'], querystring: listQuerySchema, response: { 200: successResponse(listResponse) } },
    },
    async request => {
      const permissions = requirePrincipal(request, 'admin').permissions;
      const options = listOptions(request.query);
      if (options.bomStatus) requireAdminPermission(request, 'scheme-boms.read');
      if (options.missingAsset) requireAdminPermission(request, `${assetPermissionGroups[options.missingAsset]}.read`);
      if (
        options.canPublish !== undefined ||
        options.maintenanceStatus ||
        (options.quickFilter && !['all', 'draft', 'published'].includes(options.quickFilter))
      )
        requireAdminPermission(request, 'schemes.readiness');
      const data = await listSchemes(pool, options, summaryAccess(permissions));
      return { code: 0, data } as const;
    },
  );
  routes.get(
    '/schemes/:code/history',
    {
      config: { permissions: ['schemes.read'] },
      schema: {
        tags: ['admin-schemes'],
        params: codeParamsSchema,
        response: {
          200: successResponse({
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['action', 'adminId', 'createdAt', 'revision', 'bomRevision', 'reason'],
              properties: {
                action: string,
                adminId: nullableString,
                createdAt: string,
                revision: nullableInteger,
                bomRevision: nullableInteger,
                reason: nullableString,
              },
            },
          }),
        },
      },
    },
    async request =>
      ({
        code: 0,
        data: await schemeHistory(pool, request.params.code, summaryAccess(requirePrincipal(request, 'admin').permissions)),
      }) as const,
  );
  routes.get(
    '/schemes/:code',
    {
      config: { permissions: ['schemes.read'] },
      schema: { tags: ['admin-schemes'], params: codeParamsSchema, response: { 200: successResponse(detailSchema) } },
    },
    async request => {
      const result = await listSchemes(
        pool,
        { page: 1, pageSize: 1, exactCode: request.params.code },
        summaryAccess(requirePrincipal(request, 'admin').permissions),
      );
      const data = result.data[0];
      if (!data) throw Object.assign(new Error('Scheme not found'), { statusCode: 404 });
      const designTemplate = hasAdminPermission(requirePrincipal(request, 'admin').permissions, 'design-records.detail')
        ? await getDesignTemplateSummary(pool, data.code)
        : null;
      return { code: 0, data: { ...data, designTemplate } } as const;
    },
  );
  routes.post(
    '/schemes/:code/design-template/confirm',
    {
      config: { permissions: ['schemes.promote-from-design'] },
      schema: {
        tags: ['admin-schemes'],
        params: codeParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['expectedSchemeRevision', 'expectedTemplateRevision'],
          properties: {
            expectedSchemeRevision: { type: 'integer', minimum: 1 },
            expectedTemplateRevision: { type: 'integer', minimum: 1 },
          },
        },
        response: { 200: successResponse({ type: 'object', required: ['confirmed'], properties: { confirmed: { type: 'boolean' } } }) },
      },
    },
    async request => {
      requireAdminPermission(request, 'schemes.read');
      requireAdminPermission(request, 'design-records.detail');
      requireAdminPermission(request, 'schemes.promote-from-design');
      await confirmTemplate(pool, adminUserId(request), request.params.code, request.body);
      return { code: 0, data: { confirmed: true } } as const;
    },
  );
  routes.post(
    '/schemes',
    {
      config: { permissions: ['schemes.create'] },
      schema: {
        tags: ['admin-schemes'],
        body: { type: 'object', required: ['code', 'name'], additionalProperties: false, properties: schemeProperties },
        response: schemeResponse,
      },
    },
    async request => ({ code: 0, data: await createScheme(pool, adminUserId(request), request.body) }) as const,
  );
  routes.put(
    '/schemes/:code',
    {
      config: { permissions: ['schemes.update'] },
      schema: {
        tags: ['admin-schemes'],
        params: codeParamsSchema,
        body: { type: 'object', required: ['editRevision'], additionalProperties: false, properties: updateProperties },
        response: schemeResponse,
      },
    },
    async request => {
      const { editRevision, ...input } = request.body;
      return {
        code: 0,
        data: await updateScheme(pool, request.params.code, adminUserId(request), input, editRevision),
      } as const;
    },
  );
  const count = { type: 'integer', minimum: 0 } as const;
  routes.get(
    '/schemes/:code/deletion-impact',
    {
      config: { permissions: ['schemes.delete'] },
      schema: {
        tags: ['admin-schemes'],
        params: codeParamsSchema,
        response: {
          200: successResponse({
            type: 'object',
            additionalProperties: false,
            required: [
              'canDelete',
              'published',
              'previouslyPublished',
              'assets',
              'uploads',
              'boms',
              'bomImports',
              'reviews',
              'children',
              'projects',
              'generationJobs',
              'matches',
              'conversations',
            ],
            properties: {
              canDelete: { type: 'boolean' },
              published: { type: 'boolean' },
              previouslyPublished: { type: 'boolean' },
              assets: count,
              uploads: count,
              boms: count,
              bomImports: count,
              reviews: count,
              children: count,
              projects: count,
              generationJobs: count,
              matches: count,
              conversations: count,
            },
          } as const),
        },
      },
    },
    async request => ({ code: 0, data: await getSchemeDeletionImpact(pool, request.params.code) }) as const,
  );
  routes.delete(
    '/schemes/:code',
    {
      config: { permissions: ['schemes.delete'] },
      schema: {
        tags: ['admin-schemes'],
        params: codeParamsSchema,
        response: { 200: nullDataResponse },
      },
    },
    async request => {
      await deleteScheme(pool, adminUserId(request), request.params.code);
      return { code: 0, data: null } as const;
    },
  );
}
