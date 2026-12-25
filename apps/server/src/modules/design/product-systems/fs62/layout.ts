import { Ajv } from 'ajv';
import type { DesignLayout } from '../../layouts/types.js';
import { fs62Dimensions as layoutDimensions } from './dimensions.js';
import { ajvErrorsToIssues, invalidSettings } from './migration.js';
const text = { type: 'string' } as const;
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

const validRequestLayout = new Ajv({ allErrors: true }).compile<DesignLayout>(layout);

export function validateFs62Layout(raw: unknown): asserts raw is DesignLayout {
  if (!validRequestLayout(raw)) invalidSettings('Invalid FS62 layout', ajvErrorsToIssues(validRequestLayout.errors));
}
