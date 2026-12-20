import type pg from 'pg';
import { digest } from '../../../lib/digest.js';
import { domainError } from '../../../lib/errors.js';
import { assignedAiModels } from '../../../infra/ai/config.js';
import { transaction } from '../../../infra/database.js';
import { lockCreditUser } from '../../credits/service.js';
import { jobLedger } from '../../generation/credit-jobs.js';
import { getActivePromptTemplate } from '../../prompts/service.js';
import { renderPrompt } from '../../prompts/template.js';
import { canvasArtworkHash, receipt } from './queries.js';
import {
  DIRECTIONS,
  DIRECTION_LABELS,
  type CanvasArtworkInput,
  type CanvasArtworkOffer,
  type CanvasArtworkSnapshot,
  type JobSummary,
} from './types.js';

export async function loadCanvasArtworkSnapshot(pool: pg.Pool, input: CanvasArtworkInput): Promise<CanvasArtworkSnapshot> {
  const model = (await assignedAiModels(pool, 'design_background'))[0];
  if (!model) throw domainError('MODEL_UNAVAILABLE');
  const template = await getActivePromptTemplate(pool, 'design_background', null, null);
  const body =
    template?.body ?? '为展台{{directionLabel}}生成画面背景底图。\n{{prompt}}\n底图须干净、留白合理，风格统一，方便后续品牌文字叠加。';
  const directionPrompts = Object.fromEntries(
    DIRECTIONS.map(d => [d, renderPrompt('design_background', body, { prompt: input.prompt, directionLabel: DIRECTION_LABELS[d] })]),
  ) as Record<(typeof DIRECTIONS)[number], string>;
  return {
    prompt: input.prompt,
    directionPrompts,
    model: { id: model.id, model: model.model, revision: model.revision, unitCredits: model.unitCredits },
    template: template ? { id: template.id, revision: template.revision, body: template.body } : null,
  };
}

export async function replayCanvasArtworkRequest(
  database: Pick<pg.Pool, 'query'>,
  userId: string,
  requestKey: string,
  input: CanvasArtworkInput,
) {
  const job = (
    await database.query<JobSummary>(
      `SELECT id, status, delivery_status AS "deliveryStatus", unit_credits AS "unitCredits",
       usable_count AS "usableCount", request_hash AS "requestHash"
       FROM design_background_jobs WHERE user_id = $1 AND request_key = $2`,
      [userId, requestKey],
    )
  ).rows[0];
  if (!job) return null;
  if (job.requestHash !== canvasArtworkHash(input)) throw domainError('REQUEST_CONFLICT');
  return receipt(job, true);
}

export async function createCanvasArtworkJob(
  pool: pg.Pool,
  userId: string,
  requestKey: string,
  offerId: string,
  input: CanvasArtworkInput,
  offer: CanvasArtworkOffer,
  requestId: string | null = null,
) {
  if (offer.userId !== userId || canvasArtworkHash(input) !== canvasArtworkHash(offer.input)) throw domainError('OFFER_MISMATCH');
  const snapshot = await loadCanvasArtworkSnapshot(pool, input);
  if (digest(snapshot) !== digest(offer.snapshot)) throw domainError('OFFER_STALE');
  return transaction(pool, async client => {
    await lockCreditUser(client, userId);
    const replay = await replayCanvasArtworkRequest(client, userId, requestKey, input);
    if (replay) return replay;
    const currentModel = await client.query(
      `SELECT 1 FROM ai_model_assignments a JOIN ai_models m ON m.id = a.model_id
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE a.purpose = 'design_background' AND a.model_id = $1 AND m.revision = $2 AND a.unit_credits = $3
         AND m.enabled AND p.enabled AND p.credential_ciphertext IS NOT NULL FOR SHARE OF a, m`,
      [snapshot.model.id, snapshot.model.revision, offer.unitCredits],
    );
    if (!currentModel.rowCount) throw domainError('OFFER_STALE');
    if (snapshot.template) {
      const currentTemplate = await client.query('SELECT id FROM prompt_templates WHERE id = $1 AND revision = $2 AND enabled FOR SHARE', [
        snapshot.template.id,
        snapshot.template.revision,
      ]);
      if (!currentTemplate.rowCount) throw domainError('OFFER_STALE');
    }
    const job = (
      await client.query<JobSummary>(
        `INSERT INTO design_background_jobs(user_id, request_key, request_hash, unit_credits,
         generation_snapshot, delivery_status, request_id)
         VALUES($1, $2, $3, $4, $5, 'pending', $6)
         RETURNING id, status, delivery_status AS "deliveryStatus", unit_credits AS "unitCredits",
           usable_count AS "usableCount", request_hash AS "requestHash"`,
        [userId, requestKey, canvasArtworkHash(input), offer.unitCredits, JSON.stringify(snapshot), requestId],
      )
    ).rows[0];
    if (!job) throw new Error('Canvas artwork job creation failed');
    for (const direction of DIRECTIONS)
      await client.query('INSERT INTO design_background_job_directions(job_id, direction) VALUES($1, $2)', [job.id, direction]);
    await jobLedger.reserve(client, { kind: 'canvas_artwork', id: job.id }, userId, offer.unitCredits * 4);
    await client.query('INSERT INTO design_background_job_outbox(job_id) VALUES($1)', [job.id]);
    return receipt(job, false);
  });
}
