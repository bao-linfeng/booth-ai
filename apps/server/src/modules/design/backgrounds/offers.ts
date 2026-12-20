import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import { domainError } from '../../../lib/errors.js';
import { loadCanvasArtworkSnapshot } from './service.js';
import type { CanvasArtworkInput, CanvasArtworkOffer } from './types.js';

const OFFER_TTL_SECONDS = 300;

export async function createCanvasArtworkOffer(pool: pg.Pool, redis: Pick<Redis, 'set'>, userId: string, input: CanvasArtworkInput) {
  const snapshot = await loadCanvasArtworkSnapshot(pool, input);
  if (snapshot.model.unitCredits === null) throw domainError('MODEL_UNAVAILABLE');
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + OFFER_TTL_SECONDS * 1000).toISOString();
  const offer: CanvasArtworkOffer = { userId, input, snapshot, unitCredits: snapshot.model.unitCredits, expiresAt };
  await redis.set(`canvas-artwork-offer:${id}`, JSON.stringify(offer), 'EX', OFFER_TTL_SECONDS);
  return {
    available: true,
    offer: {
      id,
      expiresAt,
      unitCredits: offer.unitCredits,
      maxCredits: offer.unitCredits * 4,
      settlementRule: 'per_usable_direction' as const,
    },
  };
}

export async function loadCanvasArtworkOffer(redis: Pick<Redis, 'get'>, offerId: string): Promise<CanvasArtworkOffer> {
  const raw = await redis.get(`canvas-artwork-offer:${offerId}`);
  if (!raw) throw domainError('OFFER_EXPIRED');
  return JSON.parse(raw) as CanvasArtworkOffer;
}
