import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { logger } from './logger.js';

export const THEME_QUEUE_NAME = 'booth-theme';
export const THEME_TASK_NAME = 'theme.generate';
export const ARTWORK_QUEUE_NAME = 'booth-artwork';
export const ARTWORK_TASK_NAME = 'artwork.generate';
export const BOOTH_CONCEPT_QUEUE_NAME = 'booth-concept';
export const BOOTH_CONCEPT_TASK_NAME = 'booth-concept.generate';
export const CS_QUEUE_NAME = 'booth-cs';
export const CS_TRANSLATE_TASK_NAME = 'cs.translate';
export const CANVAS_ARTWORK_QUEUE_NAME = 'booth-canvas-artwork';
export const CANVAS_ARTWORK_TASK_NAME = 'canvas-artwork.generate';
export const DESIGN_RENDER_QUEUE_NAME = 'booth-fs62-render';
export const DESIGN_RENDER_TASK_NAME = 'fs62-render.generate';
export const DESIGN_LAYOUT_QUEUE_NAME = 'booth-design-layout';
export const DESIGN_LAYOUT_TASK_NAME = 'design-layout.generate';
export function createQueue(connection: Redis, name: string, backoffDelay = 1000) {
  const queue = new Queue(name, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: backoffDelay },
      removeOnComplete: { age: 86400, count: 1000 },
      removeOnFail: { age: 604800, count: 1000 },
    },
  });
  queue.on('error', () => logger.error({ queue: name }, 'Queue connection error'));
  return queue;
}
