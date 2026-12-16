import { successResponse } from '../../schemas.js';

const uuid = { type: 'string', format: 'uuid' } as const;
const input = {
  type: 'object',
  additionalProperties: false,
  required: ['area', 'description'],
  properties: {
    area: { type: 'number', minimum: 1, maximum: 576 },
    height: { type: 'number', minimum: 0.511, maximum: 6 },
    description: { type: 'string', maxLength: 300 },
    round: { type: 'integer', minimum: 0, maximum: 0 },
    width: { type: 'number', minimum: 0.992, maximum: 24 },
    depth: { type: 'number', minimum: 0.992, maximum: 24 },
    referenceAssetId: uuid,
  },
} as const;
const result = {
  type: 'object',
  additionalProperties: false,
  required: ['index', 'imageUrl', 'theme'],
  properties: { index: { type: 'integer' }, imageUrl: { type: 'string' }, theme: { type: 'string' } },
} as const;
const direction = {
  type: 'object',
  additionalProperties: false,
  required: ['index', 'status', 'reason', 'imageUrl', 'theme'],
  properties: {
    index: { type: 'integer' },
    status: { type: 'string', enum: ['pending', 'submitting', 'generated', 'succeeded', 'failed'] },
    reason: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    imageUrl: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    theme: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
} as const;
const job = {
  type: 'object',
  additionalProperties: false,
  required: ['jobId', 'status', 'mode', 'input', 'directions', 'results', 'selected', 'selectedAssetId', 'createdAt', 'completedAt'],
  properties: {
    jobId: uuid,
    status: { type: 'string', enum: ['pending', 'queued', 'running', 'settling', 'succeeded', 'partially_succeeded', 'failed'] },
    mode: { type: 'string', enum: ['generated'] },
    input,
    directions: { type: 'array', minItems: 3, maxItems: 3, items: direction },
    results: { type: 'array', maxItems: 3, items: result },
    selected: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          additionalProperties: false,
          required: ['round', 'index'],
          properties: { round: { type: 'integer' }, index: { type: 'integer' } },
        },
      ],
    },
    selectedAssetId: { anyOf: [uuid, { type: 'null' }] },
    createdAt: { type: 'string', format: 'date-time' },
    completedAt: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
  },
} as const;

export const capabilitiesSchema = {
  response: {
    200: successResponse({
      type: 'object',
      additionalProperties: false,
      required: ['mode', 'liveGenerationAvailable', 'planGenerationAvailable', 'unitCredits', 'limits'],
      properties: {
        mode: { type: 'string', enum: ['generated'] },
        liveGenerationAvailable: { type: 'boolean' },
        planGenerationAvailable: { type: 'boolean' },
        unitCredits: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'null' }] },
        limits: {
          type: 'object',
          additionalProperties: false,
          required: ['minArea', 'maxArea', 'maxDescriptionLength', 'maxReferenceBytes', 'maxReferencePixels'],
          properties: {
            minArea: { type: 'number' },
            maxArea: { type: 'number' },
            maxDescriptionLength: { type: 'integer' },
            maxReferenceBytes: { type: 'integer' },
            maxReferencePixels: { type: 'integer' },
          },
        },
      },
    }),
  },
} as const;

export const uploadSchema = {
  response: {
    201: successResponse({
      type: 'object',
      additionalProperties: false,
      required: ['assetId', 'previewUrl', 'width', 'height'],
      properties: {
        assetId: uuid,
        previewUrl: { type: 'string' },
        width: { type: 'integer' },
        height: { type: 'integer' },
      },
    }),
  },
} as const;

export const inferPlanSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['assetIds', 'width', 'depth', 'height', 'storageCorner'],
    properties: {
      assetIds: { type: 'array', minItems: 1, maxItems: 6, items: uuid },
      width: { type: 'number', minimum: 0.992, maximum: 24 },
      depth: { type: 'number', minimum: 0.992, maximum: 24 },
      height: { type: 'number', minimum: 0.511, maximum: 6 },
      storageCorner: { type: 'string', enum: ['', 'rear-left', 'rear-right', 'front-left', 'front-right'] },
    },
  },
  response: {
    200: {
      description: 'SSE 流，progress 事件报告阶段，result 事件返回平面数据，error 事件报告推理失败',
      content: {
        'text/event-stream': {
          schema: { type: 'string' },
        },
      },
    },
  },
} as const;

export const submitSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['requestKey', 'input'],
    properties: {
      requestKey: { type: 'string', minLength: 1, maxLength: 128 },
      input,
    },
  },
  response: {
    '2xx': successResponse({
      type: 'object',
      additionalProperties: false,
      required: ['jobId', 'reusedRequest'],
      properties: { jobId: uuid, reusedRequest: { type: 'boolean' } },
    }),
  },
} as const;

export const jobIdSchema = {
  params: { type: 'object', additionalProperties: false, required: ['jobId'], properties: { jobId: uuid } },
  response: { 200: successResponse(job) },
} as const;

export const jobsSchema = {
  response: { 200: successResponse({ type: 'array', items: job }) },
} as const;

export const selectResultSchema = {
  params: { type: 'object', additionalProperties: false, required: ['jobId'], properties: { jobId: uuid } },
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['round', 'index'],
    properties: {
      round: { type: 'integer', minimum: 0, maximum: 0 },
      index: { type: 'integer', minimum: 0, maximum: 2 },
    },
  },
  response: {
    200: successResponse({
      type: 'object',
      additionalProperties: false,
      required: ['jobId', 'round', 'index', 'nextStep'],
      properties: {
        jobId: uuid,
        round: { type: 'integer' },
        index: { type: 'integer' },
        nextStep: { type: 'string', enum: ['client_booth_plan'] },
      },
    }),
  },
} as const;

export const handoffSchema = {
  params: { type: 'object', additionalProperties: false, required: ['jobId'], properties: { jobId: uuid } },
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['index'],
    properties: { index: { type: 'integer', minimum: 0, maximum: 2 } },
  },
  response: {
    200: successResponse({
      type: 'object',
      additionalProperties: false,
      required: ['ticket', 'expiresInSeconds'],
      properties: { ticket: { type: 'string' }, expiresInSeconds: { type: 'integer' } },
    }),
  },
} as const;

export const redeemHandoffSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['ticket'],
    properties: { ticket: { type: 'string', minLength: 43, maxLength: 43 } },
  },
  response: {
    200: successResponse({
      type: 'object',
      additionalProperties: false,
      required: ['image', 'mimeType', 'width', 'depth', 'height'],
      properties: {
        image: { type: 'string' },
        mimeType: { type: 'string', enum: ['image/png'] },
        width: { type: 'number' },
        depth: { type: 'number' },
        height: { type: 'number' },
      },
    }),
  },
} as const;

export const conceptJobEventsSchema = {
  params: { type: 'object', additionalProperties: false, required: ['jobId'], properties: { jobId: uuid } },
  response: {
    200: {
      description:
        'SSE 流：连接后推完整快照（type:snapshot），方向进度（type:direction_updated），状态变更（type:status_changed），终态（type:settled）后服务器关闭流',
      content: { 'text/event-stream': { schema: { type: 'string' } } },
    },
  },
} as const;

export const canvasTemplatesSchema = {
  response: {
    200: successResponse({
      type: 'object',
      additionalProperties: false,
      required: ['templates'],
      properties: {
        templates: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'key', 'name', 'description', 'paper', 'ink', 'accent', 'marks', 'sortOrder'],
            properties: {
              id: { type: 'string' },
              key: { type: 'string' },
              name: { type: 'string' },
              description: { type: 'string' },
              paper: { type: 'string' },
              ink: { type: 'string' },
              accent: { type: 'string' },
              marks: { type: 'string' },
              sortOrder: { type: 'integer' },
            },
          },
        },
      },
    }),
  },
} as const;
