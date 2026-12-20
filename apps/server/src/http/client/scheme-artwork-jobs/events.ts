import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { Principal } from '../../../modules/identity/principal.js';
import { streamJobEvents } from '../job-events.js';
import { artworkJobStatus } from '../../../modules/generation/artwork/queries.js';

export async function streamArtworkJobEvents(
  pool: pg.Pool,
  redis: Redis,
  jobId: string,
  principal: Principal,
  reply: FastifyReply,
): Promise<void> {
  await streamJobEvents(pool, redis, principal, reply, `artwork-job:${jobId}`, () => artworkJobStatus(pool, principal.localId, jobId));
}
