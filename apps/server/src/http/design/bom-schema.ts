import { layoutDimensions } from '../../modules/design/layouts/types.js';

const text = { type: 'string' } as const;
const nullableText = { type: ['string', 'null'] } as const;
const int = { type: 'integer' } as const;
const uuid = { type: 'string', format: 'uuid' } as const;
const quantity = { type: 'number' } as const;

function object<const P, const R extends readonly (keyof P)[]>(properties: P, required: R) {
  return { type: 'object', additionalProperties: false, properties, required } as const;
}
function mm<const Min extends number, const Max extends number>(minimum: Min, maximum: Max) {
  return { type: 'integer', minimum, maximum } as const;
}

const title = { type: 'string', minLength: 1, maxLength: 80, pattern: '\\S' } as const;
const xy = { type: 'number', minimum: -24000, maximum: 48000 } as const;
const location = { name: title, x: xy, y: xy } as const;
const angle = { type: 'integer', enum: layoutDimensions.angles } as const;
const sized = mm(1, 24000);
const wall = object(
  {
    ...location,
    id: { type: 'string', minLength: 1, maxLength: 80 },
    length: sized,
    thickness: sized,
    angle,
    height: mm(layoutDimensions.minimumPanelHeight, 6000),
    baseZ: mm(0, 5500),
    bare: { type: 'boolean' },
    posts: { type: 'boolean' },
    arches: {
      type: 'array',
      maxItems: 12,
      items: object(
        {
          span: { type: 'integer', enum: layoutDimensions.archSpans },
          reach: mm(layoutDimensions.minimumArchReach, 4000),
          offset: mm(0, 24000),
          side: { type: 'integer', enum: [-1, 1] },
        },
        ['span', 'reach', 'offset'],
      ),
    },
  },
  ['id', 'name', 'x', 'y', 'length', 'thickness', 'angle'],
);
const fixture = object(
  {
    ...location,
    width: sized,
    depth: sized,
    height: mm(1, 6000),
    angle,
    sku: { type: 'string', maxLength: 64 },
    modelId: { type: 'string', maxLength: 64 },
    kind: { type: 'string', enum: ['counter', 'display', 'meeting', 'other'] },
  },
  ['name', 'x', 'y', 'width', 'depth'],
);

export const layout = object(
  {
    width: sized,
    depth: sized,
    height: mm(layoutDimensions.minimumHeight, 6000),
    outer: { type: 'boolean' },
    carpet: { type: 'string', enum: ['gray', 'charcoal', 'sand'] },
    brief: object({ theme: { ...text, maxLength: 80 }, decor: { ...text, maxLength: 800 } }, ['theme', 'decor']),
    walls: { type: 'array', maxItems: 40, items: wall },
    columns: {
      type: 'array',
      maxItems: 40,
      items: object({ ...location, height: mm(layoutDimensions.minimumPanelHeight, 6000), angle }, ['name', 'x', 'y']),
    },
    doors: {
      type: 'array',
      maxItems: 40,
      items: object({ ...location, angle, height: { type: 'integer', enum: layoutDimensions.doorHeights } }, ['name', 'x', 'y', 'height']),
    },
    fixtures: { type: 'array', maxItems: 80, items: fixture },
    checks: { type: 'array', maxItems: 80, items: { type: 'string', maxLength: 300 } },
    cornerParts: { type: 'object', additionalProperties: { type: 'string' } },
  },
  ['width', 'depth', 'height', 'walls', 'columns', 'doors', 'fixtures'],
);

const basis = object({ rule: text, location: text, formula: text, qty: quantity }, ['rule', 'location', 'formula', 'qty']);
const row = object(
  { basis: { type: 'array', items: basis }, group: text, name: text, sku: text, spec: text, qty: quantity, unit: text, location: text },
  ['group', 'name', 'sku', 'spec', 'qty', 'unit', 'location'],
);
export const designBomSchema = object(
  {
    ruleVersion: int,
    rows: { type: 'array', items: row },
    notes: { type: 'array', items: text },
    frames: int,
    columns: int,
    fixtures: int,
    doors: int,
    walls: int,
    arches: int,
    area: quantity,
    heightMm: int,
  },
  ['ruleVersion', 'rows', 'notes', 'frames', 'columns', 'fixtures', 'doors', 'walls', 'arches', 'area', 'heightMm'],
);

const fields = { id: uuid, designId: uuid, revision: int, name: text, createdAt: { type: 'string', format: 'date-time' } } as const;
const versionKeys = ['id', 'designId', 'revision', 'name', 'createdAt'] as const;
export const bomVersionParams = object({ bomVersionId: uuid }, ['bomVersionId']);
export const designParams = object({ designId: uuid }, ['designId']);
export const modelJobParams = object({ modelJobId: uuid }, ['modelJobId']);
export const designFixtureModelParams = object({ id: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[a-z][a-z0-9-]{0,63}$' } }, [
  'id',
]);
export const designBomPreviewBody = object({ designId: uuid, layout }, ['layout']);
export const designBomDraftExportBody = object({ designId: uuid, name: title, layout }, ['name', 'layout']);
export const designBomSaveBody = object({ designId: uuid, name: title, layout }, ['designId', 'name', 'layout']);
export const designRenderingQuery = object({ designId: uuid }, ['designId']);
export const designRenderingSchema = object(
  {
    id: uuid,
    revision: int,
    createdAt: { type: 'string', format: 'date-time' },
    images: object({ front: text, left: text, right: text }, ['front', 'left', 'right']),
  },
  ['id', 'revision', 'createdAt', 'images'],
);
export const designRenderingLatestSchema = { anyOf: [designRenderingSchema, { type: 'null' }] } as const;
export const designModelJobBody = object(
  {
    designId: uuid,
    sourceHash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    layout,
    modelType: { type: 'string', enum: ['structure', 'full'] },
    preview_faces: { type: 'object', additionalProperties: { type: 'string', maxLength: 200 } },
    artworkFiles: { type: 'object', additionalProperties: { type: 'string', maxLength: 8000000 } },
  },
  ['designId', 'sourceHash', 'layout'],
);
export const designModelJobCreatedSchema = object({ id: uuid, status: text }, ['id', 'status']);
export const designModelJobSchema = object(
  {
    id: uuid,
    designId: uuid,
    sourceHash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    status: { type: 'string', enum: ['pending', 'queued', 'running', 'succeeded', 'failed'] },
    errorCode: nullableText,
    errorMessage: nullableText,
    modelUrl: nullableText,
    previews: {
      anyOf: [object({ front: text, left: text, right: text }, ['front', 'left', 'right']), { type: 'null' }],
    },
    modelType: { type: 'string', enum: ['structure', 'full'] },
    createdAt: { type: 'string', format: 'date-time' },
    completedAt: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
  },
  ['id', 'designId', 'sourceHash', 'status', 'errorCode', 'errorMessage', 'modelUrl', 'previews', 'modelType', 'createdAt', 'completedAt'],
);
export const designModelJobListQuery = object(
  {
    page: mm(1, 100000),
    pageSize: mm(1, 100),
    username: { type: 'string', maxLength: 100 },
    modelType: { type: 'string', enum: ['structure', 'full'] },
    modelJobId: { type: 'string', maxLength: 100 },
    designId: { type: 'string', maxLength: 100 },
    status: { type: 'string', enum: ['pending', 'queued', 'running', 'succeeded', 'failed'] },
  },
  [],
);
export const designModelJobLatestQuery = object(
  { designId: uuid, sourceHash: { type: 'string', pattern: '^[a-f0-9]{64}$' }, modelType: { type: 'string', enum: ['structure', 'full'] } },
  ['designId', 'sourceHash'],
);
export const designModelJobLatestSchema = { anyOf: [designModelJobSchema, { type: 'null' }] } as const;
export const designModelJobListSchema = object(
  {
    items: {
      type: 'array',
      items: object(
        {
          id: uuid,
          designId: uuid,
          modelType: { type: 'string', enum: ['structure', 'full'] },
          status: { type: 'string' },
          errorCode: nullableText,
          createdAt: { type: 'string', format: 'date-time' },
          completedAt: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
          username: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        },
        ['id', 'designId', 'modelType', 'status', 'errorCode', 'createdAt', 'completedAt', 'username'],
      ),
    },
    total: int,
    page: int,
    pageSize: int,
  },
  ['items', 'total', 'page', 'pageSize'],
);
export const designBomSavedSchema = object({ ...fields, bom: designBomSchema }, [...versionKeys, 'bom']);
export const designBomDetailSchema = object({ ...fields, username: text, layout, bom: designBomSchema }, [
  ...versionKeys,
  'username',
  'layout',
  'bom',
]);
const listRow = object({ ...fields, username: text, frames: int, fixtures: int, area: quantity, bomRuleVersion: int }, [
  ...versionKeys,
  'username',
  'frames',
  'fixtures',
  'area',
  'bomRuleVersion',
]);
export const designBomListSchema = object({ items: { type: 'array', items: listRow }, total: int }, ['items', 'total']);
export const designBomListQuery = object(
  { designId: uuid, keyword: { type: 'string', maxLength: 100 }, page: mm(1, 100000), pageSize: mm(1, 100) },
  [],
);

export const designFixtureModelItem = object(
  {
    id: { type: 'string' },
    kind: { type: 'string', enum: ['counter', 'display', 'meeting', 'other'] },
    name: text,
    width: int,
    depth: int,
    height: int,
    group: text,
    publisher: text,
    license: text,
    sku: text,
    thumbnail: text,
  },
  ['id', 'kind', 'name', 'width', 'depth', 'height'],
);
export const designFixtureModelsSchema = object({ models: { type: 'array', items: designFixtureModelItem } }, ['models']);
