import type { AssignedAiModel } from '../../../infra/ai/types.js';
import type { Config } from '../../../config.js';
import type { createStorage } from '../../../infra/storage.js';
import type { Logger } from '../../../infra/logger.js';
import type pg from 'pg';

export const DIRECTIONS = ['front', 'back', 'left', 'right'] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const DIRECTION_LABELS: Record<Direction, string> = {
  front: '正面',
  back: '背面',
  left: '左侧',
  right: '右侧',
};

export const CANVAS_ARTWORK_MAX_BYTES = 30 * 1024 * 1024;
export const CANVAS_ARTWORK_MAX_PIXELS = 40_000_000;
export const CANVAS_ARTWORK_FILE = { mimeType: 'image/jpeg', extension: 'jpg' } as const;

export interface CanvasArtworkInput {
  prompt: string;
}

export interface CanvasArtworkSnapshot {
  prompt: string;
  directionPrompts: Record<Direction, string>;
  model: Pick<AssignedAiModel, 'id' | 'model' | 'revision' | 'unitCredits'>;
  template: { id: string; revision: number; body: string } | null;
}

export interface CanvasArtworkOffer {
  userId: string;
  input: CanvasArtworkInput;
  snapshot: CanvasArtworkSnapshot;
  unitCredits: number;
  expiresAt: string;
}

export interface JobSummary {
  id: string;
  status: string;
  deliveryStatus: string;
  unitCredits: number | null;
  usableCount: number;
  requestHash: string;
}

export interface CanvasArtworkJob {
  requestId: string | null;
  userId: string;
  unitCredits: number | null;
  status: string;
  snapshot: CanvasArtworkSnapshot | null;
}

export interface CanvasArtworkResultFile {
  direction: Direction;
  ordinal: number;
  objectKey: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  checksum: string;
  widthPx: number;
  heightPx: number;
  renditions: unknown | null;
}

export type CanvasArtworkConfig = Pick<Config, 'aiModelEncryptionKey'>;
export type CanvasArtworkStorage = ReturnType<typeof createStorage>;
export type PublishCanvasArtworkEvent = (jobId: string, event: unknown) => Promise<void>;
export type Database = Pick<pg.Pool, 'query'>;

export interface CanvasArtworkRun {
  database: pg.Pool;
  jobId: string;
  job: CanvasArtworkJob;
  lease: string;
  deadline: Date;
  config: CanvasArtworkConfig;
  storage: CanvasArtworkStorage;
  log: Logger;
  publish: PublishCanvasArtworkEvent;
  draining?: AbortSignal;
}
