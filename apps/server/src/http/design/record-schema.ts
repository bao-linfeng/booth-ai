import { designBomSaveBody, designBomListQuery } from './bom-schema.js';
const { designId } = designBomSaveBody.properties;
const { page, pageSize, keyword } = designBomListQuery.properties;
const string = { type: 'string' } as const;
const nullable = { type: ['string', 'null'] } as const;
const date = { type: 'string', format: 'date-time' } as const;
const count = { type: 'integer' } as const;
const status = { type: 'string', enum: ['draft', 'saved', 'discarded', 'archived'] } as const;
export const designQuery = { type: 'object', additionalProperties: false, properties: { page, pageSize, keyword } } as const;
export const adminDesignQuery = {
  ...designQuery,
  properties: {
    page,
    pageSize,
    keyword,
    username: keyword,
    status,
    designId,
    productSystemId: designId,
    conceptJobId: designId,
    backgroundJobId: designId,
  },
} as const;
const summary = {
  type: 'object',
  additionalProperties: false,
  required: [
    'designId',
    'productSystemId',
    'productSystemLabel',
    'name',
    'username',
    'conceptJobId',
    'backgroundJobId',
    'bomVersionCount',
    'modelJobCount',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    designId,
    productSystemId: { type: 'string', format: 'uuid' },
    productSystemLabel: string,
    name: string,
    username: string,
    conceptJobId: nullable,
    backgroundJobId: nullable,
    bomVersionCount: count,
    modelJobCount: count,
    createdAt: date,
    updatedAt: date,
  },
} as const;
const adminSummary = {
  ...summary,
  required: [...summary.required, 'status'],
  properties: { ...summary.properties, status },
} as const;
export const designList = {
  type: 'object',
  additionalProperties: false,
  required: ['items', 'total'],
  properties: { items: { type: 'array', items: adminSummary }, total: count },
} as const;
const coordinate = { type: 'number' } as const;
const preview = {
  type: 'object',
  additionalProperties: false,
  required: ['width', 'depth', 'blocks'],
  properties: {
    width: coordinate,
    depth: coordinate,
    blocks: {
      type: 'array',
      maxItems: 128,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'x', 'y', 'width', 'depth'],
        properties: {
          kind: string,
          x: coordinate,
          y: coordinate,
          width: coordinate,
          depth: coordinate,
          angle: coordinate,
          bare: { type: 'boolean' },
          fixtureKind: { type: 'string', enum: ['counter', 'display', 'meeting', 'other'] },
          arches: {
            type: 'array',
            maxItems: 12,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['span', 'reach', 'offset'],
              properties: { span: coordinate, reach: coordinate, offset: coordinate, side: { type: 'integer', enum: [-1, 1] } },
            },
          },
        },
      },
    },
  },
} as const;
export const clientDesignList = {
  ...designList,
  properties: {
    ...designList.properties,
    items: {
      type: 'array',
      items: {
        ...summary,
        required: [...summary.required, 'revision', 'quoteState'],
        properties: {
          ...summary.properties,
          revision: count,
          quoteState: { type: 'string', enum: ['review_layout', 'recalculate', 'ready'] },
          preview: { anyOf: [preview, { type: 'null' }] },
        },
      },
    },
  },
} as const;
export const clientDesign = { ...summary, properties: { ...summary.properties, layout: {}, draft: {} } } as const;
export const adminDesign = {
  ...adminSummary,
  properties: {
    ...adminSummary.properties,
    promotedSchemeCodes: { type: 'array', items: string },
    layout: {},
    artwork: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          additionalProperties: false,
          required: ['source', 'style', 'brand', 'accent', 'title', 'subtitle', 'logo', 'product', 'activeFace', 'faces', 'templates'],
          properties: {
            source: { type: 'string', enum: ['official', 'ai'] },
            style: string,
            brand: string,
            accent: string,
            title: string,
            subtitle: string,
            logo: string,
            product: string,
            activeFace: string,
            faces: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['id', 'name', 'direction'],
                properties: {
                  id: string,
                  name: string,
                  direction: { type: 'string', enum: ['front', 'back', 'left', 'right'] },
                  style: string,
                  title: string,
                  image: string,
                },
              },
            },
            templates: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['key', 'name', 'paper', 'ink', 'accent', 'marks'],
                properties: { key: string, name: string, paper: string, ink: string, accent: string, marks: string },
              },
            },
          },
        },
      ],
    },
    renderingUrl: nullable,
    renderingImages: {
      anyOf: [
        { type: 'object', additionalProperties: false, properties: { front: string, left: string, right: string } },
        { type: 'null' },
      ],
    },
  },
} as const;
