import type pg from 'pg';
import type { createStorage } from '../../../infra/storage.js';
import type { DesignLayout } from '../layouts/types.js';

export type RenderStorage = Pick<ReturnType<typeof createStorage>, 'putBuffer' | 'deleteObject' | 'signDownload' | 'getBuffer'>;
export type RenderConfig = {
  blenderExecutable: string;
  assetsDirectory: string;
  bridgeUrl: string;
  bridgeTokenFile: string;
  enabled: boolean;
  supplements?: boolean;
  executionId?: string;
  signal?: AbortSignal;
  resume?: boolean;
  processTimeoutMs?: number;
  timeoutMs?: number;
  heartbeatMs?: number;
  leaseMs?: number;
  maxAttempts?: number;
  retryDelayMs?: number;
  concurrency?: number;
};
export type DesignModelJobStatus = 'pending' | 'queued' | 'running' | 'succeeded' | 'failed';
export type DesignModelType = 'structure' | 'full';
// Preserve the Blender payload and stored layout for exact reuse of earlier renders.
export type RenderLayout = DesignLayout & {
  promotionVersion?: number;
  ruleVersion?: number;
  structureOnly?: boolean;
  cornerParts?: Record<string, string>;
  connections?: unknown[];
  surfaceOptions?: Record<string, unknown>;
  previewFaces?: Record<string, string>;
  artworkFiles?: Record<string, string>;
};
export type ModelJob = {
  id: string;
  userId: string;
  designId: string;
  layout: RenderLayout;
  status: string;
  modelType: DesignModelType;
};

export type ModelArtwork = { previewFaces: Record<string, string>; artworkFiles: Record<string, string> };
type LoadRules = (version?: number) => Promise<{ version: number; settings: unknown }>;
export interface DesignRenderer {
  matchesQuoteModel?(
    job: { modelType: DesignModelType; layout: RenderLayout; sourceHash: string },
    saved: Record<string, unknown>,
    draft: Record<string, unknown> | null,
    version: number,
  ): boolean;
  prepare(client: pg.PoolClient, layout: RenderLayout, artwork: ModelArtwork, loadRules: LoadRules): Promise<RenderLayout>;
  render(pool: pg.Pool, storage: RenderStorage, config: RenderConfig, job: ModelJob, work: string, loadRules: LoadRules): Promise<void>;
}
