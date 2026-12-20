import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { Principal } from '../../modules/identity/principal.js';
import { sessionHeartbeat } from '../authentication.js';
import { streamEvents } from '../sse.js';

export async function streamJobEvents(
  pool: pg.Pool,
  redis: Redis,
  principal: Principal,
  reply: FastifyReply,
  channel: string,
  snapshot: () => Promise<{ status: string }>,
) {
  const alive = sessionHeartbeat(pool, redis, principal);
  await streamEvents(redis, reply, {
    channels: [channel],
    replay: async () => [await snapshot()],
    onHeartbeat: async send => {
      if (!(await alive())) return false;
      // Redis 发布失败时订阅仍可能保持连接，只有漏掉终态才需要补发。
      const job = await snapshot();
      if (['succeeded', 'partially_succeeded', 'failed'].includes(job.status)) {
        send(job);
        return false;
      }
    },
  });
}
