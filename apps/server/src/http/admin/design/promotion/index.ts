import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { Config } from '../../../../config.js';
import type { Storage } from '../../../../modules/design-promotion/assets.js';
import { promote } from '../../../../modules/design-promotion/service.js';
import { listPromotionOptions } from '../../../../modules/design/records/promotion.js';
import { listMappings, saveMapping, removeMapping } from '../../../../modules/design-materials/mappings.js';
import { adminUserId } from '../../../authentication.js';
import { designParams } from '../../../design/bom-schema.js';
import { successResponse } from '../../../schemas.js';
import type { TypeProvider } from '../../../type-provider.js';
import { requireAdminPermission } from '../../authorization.js';

const uuid = { type: 'string', format: 'uuid' } as const;
const nullableId = { type: ['string', 'null'] } as const;
const text = { type: 'string', maxLength: 1000, pattern: '\\S' } as const;
function object<const P, const R extends readonly (keyof P)[]>(properties: P, required: R) {
  return { type: 'object', additionalProperties: false, properties, required } as const;
}
const revision = { type: 'integer', minimum: 1 } as const;
const body = object(
  {
    requestKey: uuid,
    expectedRevision: revision,
    mode: { type: 'string', enum: ['structure', 'full'] },
    fullModelJobId: uuid,
    structureModelJobId: uuid,
    bomVersionId: uuid,
    authorizationBasis: text,
    authorizedScope: text,
  },
  ['requestKey', 'expectedRevision', 'mode', 'bomVersionId', 'authorizationBasis'],
);
const result = object({ status: { type: 'string', enum: ['completed', 'rendering'] }, schemeCode: text, fullModelJobId: uuid }, [
  'status',
  'fullModelJobId',
]);
const options = object({ revision, fullModelJobId: nullableId, structureModelJobId: nullableId, bomVersionId: nullableId }, [
  'revision',
  'fullModelJobId',
  'structureModelJobId',
  'bomVersionId',
]);
const mapping = {
  sku: text,
  erpCode: text,
  productModel: text,
  sourceUnit: text,
  measurementKind: { type: 'string', enum: ['count', 'length', 'area'] },
  factor: { type: 'number', exclusiveMinimum: 0, maximum: 1e9 },
} as const;
const mappings = object(
  {
    items: { type: 'array', items: object(mapping, ['sku', 'erpCode', 'productModel']) },
    pending: { type: 'array', items: object({ sku: text, sourceUnit: text, productName: text }, ['sku', 'sourceUnit', 'productName']) },
  },
  ['items', 'pending'],
);
const success = { 200: successResponse(object({ success: { type: 'boolean' } }, ['success'])) };
const tags = ['admin-design'];
const config = { permissions: ['schemes.promote-from-design'] } as const;
async function checkPromotion(request: FastifyRequest) {
  requireAdminPermission(request, 'schemes.promote-from-design');
  for (const permission of [
    'design-records.detail',
    'schemes.create',
    'assets-models.upload',
    'assets-renderings.upload',
    'scheme-boms.import',
    'scheme-boms.read',
  ] as const)
    requireAdminPermission(request, permission);
}
export async function registerPromotionRoutes(app: FastifyInstance, pool: pg.Pool, storage: Storage, settings: Config) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    '/design/records/:designId/promotion-options',
    { config, preHandler: checkPromotion, schema: { tags, params: designParams, response: { 200: successResponse(options) } } },
    async request => ({ code: 0, data: await listPromotionOptions(pool, request.params.designId) }) as const,
  );
  routes.post(
    '/design/records/:designId/promote',
    { config, preHandler: checkPromotion, schema: { tags, params: designParams, body, response: { 200: successResponse(result) } } },
    async request =>
      ({
        code: 0,
        data: await promote(pool, storage, settings.designRenderer, adminUserId(request), {
          ...request.body,
          designId: request.params.designId,
        }),
      }) as const,
  );

  const path = '/design/material-mappings';
  routes.get(
    path,
    {
      config: { permissions: ['design-material-mappings.read'] },
      schema: { tags, querystring: object({ productSystemId: uuid }, ['productSystemId']), response: { 200: successResponse(mappings) } },
    },
    async request => {
      requireAdminPermission(request, 'design-material-mappings.read');
      return { code: 0, data: await listMappings(pool, request.query.productSystemId) } as const;
    },
  );
  const write = { permissions: ['design-material-mappings.update'] } as const;
  routes.put(
    path,
    {
      config: write,
      schema: {
        tags,
        body: object({ ...mapping, productSystemId: uuid }, ['productSystemId', 'sku', 'erpCode', 'productModel']),
        response: success,
      },
    },
    async request => {
      requireAdminPermission(request, 'design-material-mappings.update');
      await saveMapping(pool, request.body);
      return { code: 0, data: { success: true } } as const;
    },
  );
  routes.delete(
    path,
    {
      config: write,
      schema: { tags, querystring: object({ productSystemId: uuid, sku: text }, ['productSystemId', 'sku']), response: success },
    },
    async request => {
      requireAdminPermission(request, 'design-material-mappings.update');
      await removeMapping(pool, request.query);
      return { code: 0, data: { success: true } } as const;
    },
  );
}
