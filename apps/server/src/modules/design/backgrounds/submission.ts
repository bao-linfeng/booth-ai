import type { Redis } from 'ioredis';
import type pg from 'pg';
import { loadCanvasArtworkOffer } from './offers.js';
import { createCanvasArtworkJob, replayCanvasArtworkRequest } from './service.js';
import type { CanvasArtworkInput } from './types.js';

export type CanvasArtworkSubmissionInput = CanvasArtworkInput & { requestKey: string; offerId: string };

export async function submitCanvasArtworkJob(
  pool: pg.Pool,
  redis: Pick<Redis, 'get'>,
  userId: string,
  input: CanvasArtworkSubmissionInput,
  requestId: string | null = null,
) {
  const replay = await replayCanvasArtworkRequest(pool, userId, input.requestKey, input);
  if (replay) return replay;
  const offer = await loadCanvasArtworkOffer(redis, input.offerId);
  return createCanvasArtworkJob(pool, userId, input.requestKey, input.offerId, input, offer, requestId);
}
