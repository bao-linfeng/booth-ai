import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { Principal } from '../../../../modules/identity/principal.js';
import { streamJobEvents } from '../../job-events.js';
import { canvasArtworkJobStatus } from '../../../../modules/design/backgrounds/queries.js';

export async function streamCanvasArtworkJobEvents(
  pool: pg.Pool,
  redis: Redis,
  jobId: string,
  principal: Principal,
  reply: FastifyReply,
): Promise<void> {
  await streamJobEvents(pool, redis, principal, reply, `canvas-artwork-job:${jobId}`, () =>
    canvasArtworkJobStatus(pool, principal.localId, jobId),
  );
}
