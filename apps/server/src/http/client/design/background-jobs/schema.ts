import { successResponse } from '../../../schemas.js';
import { eventsTicketSchema, generationCreditsSchema } from '../../scheme-theme-jobs/schema.js';

const uuid = { type: 'string', format: 'uuid' } as const;
const nullableString = { type: ['string', 'null'] } as const;
const direction = { type: 'string', enum: ['front', 'back', 'left', 'right'] } as const;
const jobParams = { type: 'object', required: ['backgroundJobId'], properties: { backgroundJobId: uuid } } as const;

const receiptProperties = {
  jobId: { type: 'string' },
  status: { type: 'string' },
  deliveryStatus: { type: 'string' },
  reusedRequest: { type: 'boolean' },
  credits: generationCreditsSchema,
  pollAfterMs: { type: ['integer', 'null'] },
} as const;
const receiptRequired = ['jobId', 'status', 'deliveryStatus', 'reusedRequest', 'credits', 'pollAfterMs'] as const;

export const canvasArtworkOfferSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['prompt'],
    properties: { prompt: { type: 'string', minLength: 1, maxLength: 500 } },
  },
  response: {
    200: successResponse({
      type: 'object',
      additionalProperties: false,
      required: ['available', 'offer'],
      properties: {
        available: { type: 'boolean' },
        offer: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'expiresAt', 'unitCredits', 'maxCredits', 'settlementRule'],
          properties: {
            id: { type: 'string' },
            expiresAt: { type: 'string', format: 'date-time' },
            unitCredits: { type: 'integer' },
            maxCredits: { type: 'integer' },
            settlementRule: { type: 'string' },
          },
        },
      },
    }),
  },
} as const;

export const canvasArtworkSubmissionSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['prompt', 'requestKey', 'offerId'],
    properties: {
      prompt: { type: 'string', minLength: 1, maxLength: 500 },
      requestKey: uuid,
      offerId: uuid,
    },
  },
  response: {
    '2xx': successResponse({
      type: 'object',
      additionalProperties: false,
      required: receiptRequired,
      properties: receiptProperties,
    }),
  },
} as const;

export const canvasArtworkJobSchema = {
  params: jobParams,
  response: {
    200: successResponse({
      type: 'object',
      additionalProperties: false,
      required: [...receiptRequired, 'phase', 'directions', 'missingDirections'],
      properties: {
        ...receiptProperties,
        phase: nullableString,
        directions: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['direction', 'status', 'reason'],
            properties: {
              direction,
              status: { type: 'string' },
              reason: nullableString,
              width: { type: 'integer' },
              height: { type: 'integer' },
              byteSize: { type: 'number' },
              filename: { type: 'string' },
              previewUrl: { type: 'string' },
            },
          },
        },
        missingDirections: { type: 'array', items: direction },
      },
    }),
  },
} as const;

export const canvasArtworkListSchema = {
  response: {
    200: successResponse({
      type: 'object',
      additionalProperties: false,
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['jobId', 'status', 'deliveryStatus', 'createdAt'],
            properties: {
              jobId: { type: 'string' },
              status: { type: 'string' },
              deliveryStatus: { type: 'string' },
              createdAt: { type: 'string', format: 'date-time' },
              prompt: { type: 'string' },
            },
          },
        },
      },
    }),
  },
} as const;

export const canvasArtworkTicketSchema = { params: jobParams, ...eventsTicketSchema } as const;
export const canvasArtworkEventsSchema = {
  params: jobParams,
  querystring: {
    type: 'object',
    additionalProperties: false,
    required: ['ticket'],
    properties: { ticket: uuid },
  },
} as const;
