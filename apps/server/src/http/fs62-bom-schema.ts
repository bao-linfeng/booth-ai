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
const angle = { type: 'integer', enum: [0, 45, 60, 90, -45, -60, -90] } as const;
const sized = mm(1, 24000);
const wall = object(
  {
    ...location,
    id: { type: 'string', minLength: 1, maxLength: 80 },
    length: sized,
    thickness: sized,
    angle,
    height: mm(496, 6000),
    baseZ: mm(0, 5500),
    bare: { type: 'boolean' },
    posts: { type: 'boolean' },
    arches: {
      type: 'array',
      maxItems: 12,
      items: object(
        {
          span: { type: 'integer', enum: [496, 992] },
          reach: mm(992, 4000),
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

const layout = object(
  {
    width: sized,
    depth: sized,
    height: mm(511, 6000),
    outer: { type: 'boolean' },
    carpet: { type: 'string', enum: ['gray', 'charcoal', 'sand'] },
    brief: object({ theme: { ...text, maxLength: 80 }, decor: { ...text, maxLength: 800 } }, ['theme', 'decor']),
    walls: { type: 'array', maxItems: 40, items: wall },
    columns: { type: 'array', maxItems: 40, items: object({ ...location, height: mm(496, 6000), angle }, ['name', 'x', 'y']) },
    doors: {
      type: 'array',
      maxItems: 40,
      items: object({ ...location, angle, height: { type: 'integer', enum: [1984, 2418, 2480, 2976] } }, ['name', 'x', 'y', 'height']),
    },
    fixtures: { type: 'array', maxItems: 80, items: fixture },
    checks: { type: 'array', maxItems: 80, items: { type: 'string', maxLength: 300 } },
    cornerParts: { type: 'object', additionalProperties: { type: 'string' } },
  },
  ['width', 'depth', 'height', 'walls', 'columns', 'doors', 'fixtures'],
);

const row = object({ group: text, name: text, sku: text, spec: text, qty: quantity, unit: text, location: text }, [
  'group',
  'name',
  'sku',
  'spec',
  'qty',
  'unit',
  'location',
]);
export const fs62BomSchema = object(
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
export const fs62VersionParams = object({ id: uuid }, ['id']);
export const fs62FixtureModelParams = object({ id: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[a-z][a-z0-9-]{0,63}$' } }, [
  'id',
]);
export const fs62BomPreviewBody = object({ layout }, ['layout']);
export const fs62BomDraftExportBody = object({ name: title, layout }, ['name', 'layout']);
export const fs62BomSaveBody = object({ designId: uuid, name: title, layout }, ['designId', 'name', 'layout']);
export const fs62RenderingQuery = object({ designId: uuid }, ['designId']);
export const fs62RenderingSchema = object(
  {
    id: uuid,
    revision: int,
    createdAt: { type: 'string', format: 'date-time' },
    images: object({ front: text, left: text, right: text }, ['front', 'left', 'right']),
  },
  ['id', 'revision', 'createdAt', 'images'],
);
export const fs62RenderingLatestSchema = { anyOf: [fs62RenderingSchema, { type: 'null' }] } as const;
export const fs62ModelJobBody = object(
  {
    designId: uuid,
    sourceHash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    layout,
    structureOnly: { type: 'boolean' },
    preview_faces: { type: 'object', additionalProperties: { type: 'string', maxLength: 200 } },
    artworkFiles: { type: 'object', additionalProperties: { type: 'string', maxLength: 8000000 } },
  },
  ['designId', 'sourceHash', 'layout'],
);
export const fs62ModelJobCreatedSchema = object({ id: uuid, status: text }, ['id', 'status']);
export const fs62ModelJobSchema = object(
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
    structureOnly: { type: 'boolean' },
    createdAt: { type: 'string', format: 'date-time' },
    completedAt: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
  },
  [
    'id',
    'designId',
    'sourceHash',
    'status',
    'errorCode',
    'errorMessage',
    'modelUrl',
    'previews',
    'structureOnly',
    'createdAt',
    'completedAt',
  ],
);
export const fs62ModelJobListQuery = object(
  {
    page: mm(1, 100000),
    pageSize: mm(1, 100),
    username: { type: 'string', maxLength: 100 },
    structureOnly: { type: 'boolean' },
    jobId: { type: 'string', maxLength: 100 },
    designId: { type: 'string', maxLength: 100 },
    status: { type: 'string', enum: ['pending', 'queued', 'running', 'succeeded', 'failed'] },
  },
  [],
);
export const fs62ModelJobLatestQuery = object(
  { designId: uuid, sourceHash: { type: 'string', pattern: '^[a-f0-9]{64}$' }, structureOnly: { type: 'boolean' } },
  ['designId', 'sourceHash'],
);
export const fs62ModelJobLatestSchema = { anyOf: [fs62ModelJobSchema, { type: 'null' }] } as const;
export const fs62ModelJobListSchema = object(
  {
    items: {
      type: 'array',
      items: object(
        {
          id: uuid,
          designId: uuid,
          structureOnly: { type: 'boolean' },
          status: { type: 'string' },
          errorCode: nullableText,
          createdAt: { type: 'string', format: 'date-time' },
          completedAt: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
          username: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        },
        ['id', 'designId', 'structureOnly', 'status', 'errorCode', 'createdAt', 'completedAt', 'username'],
      ),
    },
    total: int,
    page: int,
    pageSize: int,
  },
  ['items', 'total', 'page', 'pageSize'],
);
export const fs62BomSavedSchema = object({ ...fields, bom: fs62BomSchema }, [...versionKeys, 'bom']);
export const fs62BomDetailSchema = object({ ...fields, username: text, layout, bom: fs62BomSchema }, [
  ...versionKeys,
  'username',
  'layout',
  'bom',
]);
const listRow = object({ ...fields, username: text, frames: int, fixtures: int, area: quantity, ruleVersion: int }, [
  ...versionKeys,
  'username',
  'frames',
  'fixtures',
  'area',
  'ruleVersion',
]);
export const fs62BomListSchema = object({ items: { type: 'array', items: listRow }, total: int }, ['items', 'total']);
export const fs62BomListQuery = object(
  { designId: uuid, keyword: { type: 'string', maxLength: 100 }, page: mm(1, 100000), pageSize: mm(1, 100) },
  [],
);

const ruleScope = { type: 'string', enum: ['plan', 'wall', 'arch', 'column', 'door', 'fixture'] } as const;
const ruleName = { type: 'string', minLength: 1, maxLength: 200, pattern: '\\S' } as const;
const ruleSettings = object(
  {
    deckMm: mm(0, 100),
    longEdgeThresholdMm: mm(992, 6000),
    columnCapExposureMm: mm(0, 62),
    cornerGraphicExtensionMm: mm(0, 62),
    archOutsideGraphicMm: { type: 'number', minimum: 1, maximum: 2000 },
    archInsideGraphicMm: { type: 'number', minimum: 1, maximum: 2000 },
    rules: {
      type: 'array',
      maxItems: 80,
      items: {
        anyOf: [
          object({ kind: { const: 'review' }, per: ruleScope, name: ruleName }, ['kind', 'per', 'name']),
          object(
            {
              kind: { const: 'material' },
              per: ruleScope,
              name: ruleName,
              sku: { ...ruleName, maxLength: 64 },
              spec: { ...text, maxLength: 120 },
              quantity: mm(1, 1000),
              unit: { ...ruleName, maxLength: 12 },
            },
            ['kind', 'per', 'name', 'sku', 'spec', 'quantity', 'unit'],
          ),
        ],
      },
    },
  },
  [
    'deckMm',
    'longEdgeThresholdMm',
    'columnCapExposureMm',
    'cornerGraphicExtensionMm',
    'archOutsideGraphicMm',
    'archInsideGraphicMm',
    'rules',
  ],
);
export const fs62BomRuleVersionSchema = object({ version: int, settings: ruleSettings, createdAt: fields.createdAt }, [
  'version',
  'settings',
  'createdAt',
]);
export const fs62BomRuleUpdateBody = object({ expectedVersion: { type: 'integer', minimum: 1 }, settings: ruleSettings }, [
  'expectedVersion',
  'settings',
]);

export const fs62FixtureModelItem = object(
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
export const fs62FixtureModelsSchema = object({ models: { type: 'array', items: fs62FixtureModelItem } }, ['models']);
