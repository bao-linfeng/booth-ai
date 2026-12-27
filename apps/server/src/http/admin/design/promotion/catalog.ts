import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { domainError } from '../../../../lib/errors.js';
import { currencyCodes } from '../../../../modules/projects/schema.js';
import { listMappings, readMappings, saveMapping, removeMapping } from '../../../../modules/design-materials/mappings.js';
import { catalogWorkbook, importCatalog } from '../../../../modules/design-materials/catalog-workbook.js';
import { requirePrincipal } from '../../../authentication.js';
import { successResponse, fileResponse } from '../../../schemas.js';
import { readUploadedFile, workbookUploadMaxBytes } from '../../../uploads.js';
import type { TypeProvider } from '../../../type-provider.js';
import { requireAdminPermission, hasAdminPermission } from '../../authorization.js';

const uuid = { type: 'string', format: 'uuid' } as const;
const text = { type: 'string' } as const;
const requiredText = { type: 'string', maxLength: 1000, pattern: '\\S' } as const;
const optionalText = { type: ['string', 'null'], maxLength: 1000 } as const;
const bool = { type: 'boolean' } as const;
function object<const P, const R extends readonly (keyof P)[]>(properties: P, required: R) {
  return { type: 'object', additionalProperties: false, properties, required } as const;
}
const mapping = {
  sku: requiredText,
  erpCode: requiredText,
  productModel: requiredText,
  productName: text,
  enabled: bool,
  remark: optionalText,
  defaultUnit: optionalText,
  referencePrice: optionalText,
  referenceCurrency: optionalText,
  referencePriceBasis: optionalText,
  sourceUnit: requiredText,
  measurementKind: { type: 'string', enum: ['count', 'length', 'area'] },
  factor: { type: 'number', exclusiveMinimum: 0, maximum: 1e9 },
} as const;
const item = object(mapping, ['sku', 'erpCode', 'productModel']);
const items = { type: 'array', items: item } as const;
const mappings = object(
  {
    items,
    pending: { type: 'array', items: object({ sku: text, sourceUnit: text, productName: text }, ['sku', 'sourceUnit', 'productName']) },
    references: { type: 'array', items: object({ sku: text, label: text }, ['sku', 'label']) },
  },
  ['items', 'pending', 'references'],
);
const preview = object(
  {
    hash: text,
    valid: bool,
    committed: bool,
    results: {
      type: 'array',
      items: object({ row: { type: 'integer' }, action: text, item, message: text }, ['row', 'action', 'item', 'message']),
    },
  },
  ['hash', 'valid', 'committed', 'results'],
);
const success = { 200: successResponse(object({ success: bool }, ['success'])) };
const tags = ['admin-design'];
const path = '/design/material-mappings';
const read = { permissions: ['design-material-mappings.read'] } as const;
const write = { permissions: ['design-material-mappings.update'] } as const;
const select = {
  permissions: ['design-material-mappings.read', 'design-bom-rules.write', 'scheme-boms.update', 'projects.quotation'],
} as const;
export function registerMaterialCatalog(app: FastifyInstance, pool: pg.Pool) {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    path,
    {
      config: read,
      schema: { tags, querystring: object({ productSystemId: uuid }, ['productSystemId']), response: { 200: successResponse(mappings) } },
    },
    async request => {
      requireAdminPermission(request, 'design-material-mappings.read');
      return { code: 0, data: await listMappings(pool, request.query.productSystemId) } as const;
    },
  );
  routes.get(
    path + '/options',
    {
      config: select,
      schema: {
        tags,
        querystring: object({ productSystemId: uuid, includeDisabled: bool }, ['productSystemId']),
        response: { 200: successResponse(items) },
      },
    },
    async request => {
      const actor = requirePrincipal(request, 'admin');
      if (!select.permissions.some(code => hasAdminPermission(actor.permissions, code))) throw domainError('ACCESS_DENIED', 403);
      return { code: 0, data: await readMappings(pool, request.query.productSystemId, undefined, request.query.includeDisabled) } as const;
    },
  );
  routes.put(
    path,
    {
      config: write,
      schema: {
        tags,
        body: object({ ...mapping, productSystemId: uuid, createOnly: bool, productName: requiredText }, [
          'productSystemId',
          'sku',
          'erpCode',
          'productModel',
          'productName',
        ]),
        response: success,
      },
    },
    async request => {
      requireAdminPermission(request, 'design-material-mappings.update');
      await saveMapping(pool, request.body, currencyCodes);
      return { code: 0, data: { success: true } } as const;
    },
  );
  routes.delete(
    path,
    {
      config: write,
      schema: { tags, querystring: object({ productSystemId: uuid, sku: requiredText }, ['productSystemId', 'sku']), response: success },
    },
    async request => {
      requireAdminPermission(request, 'design-material-mappings.update');
      await removeMapping(pool, request.query);
      return { code: 0, data: { success: true } } as const;
    },
  );
  app.get<{ Querystring: { productSystemId: string; template?: boolean } }>(
    path + '/workbook',
    {
      config: read,
      schema: { tags, querystring: object({ productSystemId: uuid, template: bool }, ['productSystemId']), response: fileResponse('xlsx') },
    },
    async (request, reply) => {
      requireAdminPermission(request, 'design-material-mappings.read');
      const file = await catalogWorkbook(pool, request.query.productSystemId, !!request.query.template, currencyCodes);
      return reply
        .header('Content-Disposition', 'attachment; filename="materials.xlsx"')
        .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .send(file);
    },
  );
  routes.post(
    path + '/import',
    {
      config: write,
      schema: {
        tags,
        querystring: object({ productSystemId: uuid, previewHash: { type: 'string', pattern: '^[a-f0-9]{64}$' } }, ['productSystemId']),
        response: { 200: successResponse(preview) },
      },
    },
    async request => {
      requireAdminPermission(request, 'design-material-mappings.update');
      const data = await request.file({ limits: { fileSize: workbookUploadMaxBytes } });
      if (!data) throw domainError('FILE_REQUIRED', 400);
      if (!data.filename.toLowerCase().endsWith('.xlsx')) throw domainError('UNSUPPORTED_FILE_TYPE', 400);
      return {
        code: 0,
        data: await importCatalog(
          pool,
          request.query.productSystemId,
          await readUploadedFile(data),
          currencyCodes,
          request.query.previewHash,
        ),
      } as const;
    },
  );
}
