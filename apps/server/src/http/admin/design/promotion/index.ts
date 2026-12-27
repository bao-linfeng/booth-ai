import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { Config } from '../../../../config.js';
import type { Storage } from '../../../../modules/design-promotion/assets.js';
import { promote } from '../../../../modules/design-promotion/service.js';
import { listPromotionOptions } from '../../../../modules/design/records/promotion.js';
import { registerMaterialCatalog } from './catalog.js';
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
    supplements: { type: 'boolean' },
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
    async request => {
      if (request.body.supplements) {
        requireAdminPermission(request, 'assets-masks.upload');
        requireAdminPermission(request, 'assets-drawings.upload');
      }
      return {
        code: 0,
        data: await promote(pool, storage, settings.designRenderer, adminUserId(request), {
          ...request.body,
          designId: request.params.designId,
        }),
      } as const;
    },
  );

  registerMaterialCatalog(app, pool);
}
