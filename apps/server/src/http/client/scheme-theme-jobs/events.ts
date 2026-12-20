import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { Principal } from '../../../modules/identity/principal.js';
import { streamJobEvents } from '../job-events.js';
import { themeJobStatus } from '../../../modules/generation/theme/queries.js';

export async function streamThemeJobEvents(
  pool: pg.Pool,
  redis: Redis,
  jobId: string,
  principal: Principal,
  reply: FastifyReply,
): Promise<void> {
  await streamJobEvents(pool, redis, principal, reply, `theme-job:${jobId}`, () => themeJobStatus(pool, principal.localId, jobId));
}
