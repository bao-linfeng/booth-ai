import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { Principal } from '../../../../modules/identity/principal.js';
import { sessionHeartbeat } from '../../../authentication.js';
import { streamEvents } from '../../../sse.js';
import { canvasArtworkJobStatus } from '../../../../modules/design/backgrounds/queries.js';

export async function streamCanvasArtworkJobEvents(
  pool: pg.Pool,
  redis: Redis,
  jobId: string,
  principal: Principal,
  reply: FastifyReply,
): Promise<void> {
  const userId = principal.localId;
  await streamEvents(redis, reply, {
    channels: [`canvas-artwork-job:${jobId}`],
    onHeartbeat: sessionHeartbeat(pool, redis, principal),
    replay: async () => {
      return [await canvasArtworkJobStatus(pool, userId, jobId)];
    },
  });
}
