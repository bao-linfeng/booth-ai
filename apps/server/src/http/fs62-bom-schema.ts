const text = { type: 'string' } as const;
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
    sku: { type: 'string', maxLength: 64 },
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
    walls: { type: 'array', maxItems: 40, items: wall },
    columns: { type: 'array', maxItems: 40, items: object({ ...location, height: mm(496, 6000), angle }, ['name', 'x', 'y']) },
    doors: {
      type: 'array',
      maxItems: 40,
      items: object({ ...location, height: { type: 'integer', enum: [1984, 2418, 2480, 2976] } }, ['name', 'x', 'y', 'height']),
    },
    fixtures: { type: 'array', maxItems: 80, items: fixture },
    checks: { type: 'array', maxItems: 80, items: { type: 'string', maxLength: 300 } },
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
export const fs62BomPreviewBody = object({ layout }, ['layout']);
export const fs62BomDraftExportBody = object({ name: title, layout }, ['name', 'layout']);
export const fs62BomSaveBody = object({ designId: uuid, name: title, layout }, ['designId', 'name', 'layout']);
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
export const fs62BomListQuery = object({ keyword: { type: 'string', maxLength: 100 }, page: mm(1, 100000), pageSize: mm(1, 100) }, []);
