import type pg from 'pg';
import { digest } from '../../../lib/digest.js';
import { domainError } from '../../../lib/errors.js';
import type { createStorage } from '../../../infra/storage.js';
import { signImage } from '../../media/links.js';
import {
  DIRECTIONS,
  type CanvasArtworkInput,
  type CanvasArtworkResultFile,
  type CanvasArtworkSnapshot,
  type Database,
  type Direction,
  type JobSummary,
} from './types.js';
import type { GenerationCredits } from '../../generation/credits-view.js';

export function canvasArtworkHash(input: CanvasArtworkInput): string {
  return digest([input.prompt]);
}

export function canvasArtworkCredits(job: Pick<JobSummary, 'status' | 'unitCredits' | 'usableCount'>): GenerationCredits {
  const price = job.unitCredits ?? 0;
  const terminal = ['succeeded', 'partially_succeeded', 'failed'].includes(job.status);
  return {
    status: terminal ? (job.usableCount ? 'settled' : 'released') : 'reserved',
    reservedCredits: price * 4,
    heldCredits: terminal ? 0 : price * 4,
    chargedCredits: terminal ? price * job.usableCount : 0,
    releasedCredits: terminal ? price * (4 - job.usableCount) : 0,
  };
}

export function receipt(job: JobSummary, reusedRequest: boolean) {
  return {
    jobId: job.id,
    status: job.status,
    deliveryStatus: job.deliveryStatus,
    reusedRequest,
    credits: canvasArtworkCredits(job),
    pollAfterMs: ['succeeded', 'partially_succeeded', 'failed'].includes(job.status) ? null : 2000,
  };
}

export async function ownedCanvasArtworkJob(database: Database, userId: string, jobId: string) {
  const job = (
    await database.query<JobSummary & { snapshot: CanvasArtworkSnapshot | null; phase: string | null }>(
      `SELECT id, status, delivery_status AS "deliveryStatus", unit_credits AS "unitCredits",
       usable_count AS "usableCount", request_hash AS "requestHash", generation_snapshot AS snapshot, phase
       FROM design_background_jobs WHERE id = $1 AND user_id = $2`,
      [jobId, userId],
    )
  ).rows[0];
  if (!job) throw domainError('CANVAS_ARTWORK_NOT_FOUND', 404);
  return job;
}

export async function canvasArtworkResultFiles(database: Database, jobId: string): Promise<CanvasArtworkResultFile[]> {
  return (
    await database.query<CanvasArtworkResultFile>(
      `SELECT direction, ordinal, object_key AS "objectKey", original_filename AS filename,
       mime_type AS "mimeType", byte_size AS "byteSize", checksum, width_px AS "widthPx", height_px AS "heightPx", renditions
       FROM design_background_job_results WHERE job_id = $1 ORDER BY ordinal`,
      [jobId],
    )
  ).rows;
}

export async function getCanvasArtworkJob(
  pool: pg.Pool,
  storage: Pick<ReturnType<typeof createStorage>, 'signDownload'>,
  userId: string,
  jobId: string,
) {
  const job = await ownedCanvasArtworkJob(pool, userId, jobId);
  const files = await canvasArtworkResultFiles(pool, jobId);
  const states = (
    await pool.query<{ direction: Direction; status: string; reason: string | null }>(
      'SELECT direction, status, reason FROM design_background_job_directions WHERE job_id = $1',
      [jobId],
    )
  ).rows;
  const renditionsMap = new Map(files.map(f => [f.objectKey, f.renditions]));
  const directions = await Promise.all(
    DIRECTIONS.map(async direction => {
      const file = files.find(f => f.direction === direction);
      const state = states.find(s => s.direction === direction);
      return {
        direction,
        status: state?.status ?? 'failed',
        reason: state?.reason ?? null,
        ...(file
          ? {
              width: file.widthPx,
              height: file.heightPx,
              byteSize: file.byteSize,
              filename: file.filename,
              previewUrl: await signImage(
                storage,
                {
                  objectKey: file.objectKey,
                  renditions: renditionsMap.get(file.objectKey) as Parameters<typeof signImage>[1]['renditions'],
                },
                'preview',
                300,
              ),
            }
          : {}),
      };
    }),
  );
  return {
    ...receipt(job, false),
    phase: job.phase,
    directions,
    missingDirections: DIRECTIONS.filter(d => !files.some(f => f.direction === d)),
  };
}

export async function canvasArtworkJobStatus(
  pool: Pick<pg.Pool, 'query'>,
  userId: string,
  jobId: string,
): Promise<{ status: string; phase: string | null; deliveryStatus: string }> {
  const job = (
    await pool.query<{ status: string; phase: string | null; deliveryStatus: string }>(
      'SELECT status, phase, delivery_status AS "deliveryStatus" FROM design_background_jobs WHERE id = $1 AND user_id = $2',
      [jobId, userId],
    )
  ).rows[0];
  if (!job) throw new Error('Canvas artwork job not found');
  return job;
}

export async function listCanvasArtworkJobs(pool: pg.Pool, userId: string) {
  const rows = (
    await pool.query<{ jobId: string; status: string; deliveryStatus: string; createdAt: Date; prompt: string | null }>(
      `SELECT id AS "jobId", status, delivery_status AS "deliveryStatus", created_at AS "createdAt",
              generation_snapshot->>'prompt' AS "prompt"
       FROM design_background_jobs WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 20`,
      [userId],
    )
  ).rows;
  return { items: rows.map(r => ({ ...r, createdAt: r.createdAt.toISOString(), prompt: r.prompt ?? undefined })) };
}
