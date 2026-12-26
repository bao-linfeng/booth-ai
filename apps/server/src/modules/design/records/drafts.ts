import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { transaction } from '../../../infra/database.js';
import type { createStorage } from '../../../infra/storage.js';
import { enqueueLayoutJob } from '../layouts/jobs.js';
import { defaultDesignSystem, systemByCode } from '../product-systems/index.js';

type Dimensions = { width: number; depth: number; height: number; storageCorner: string };
type Job = {
  jobId: string;
  status: 'pending' | 'generating' | 'succeeded' | 'failed' | 'cancelled';
  stage: string | null;
  reason: string | null;
  result: Record<string, unknown> | null;
};
type Identity = { browser?: string; guest?: string; userId: string | null };
type Browser = { id: string; userId: string | null; guestHash: string };
type Changes = { name?: string; layout?: Record<string, unknown>; draft?: Record<string, unknown> };
type Create = Changes & {
  requestId: string;
  sourceType: 'blank' | 'template' | 'reference' | 'concept';
  referenceAssetIds?: string[];
  generationInput?: Dimensions;
  conceptJobId?: string;
};
type Draft = {
  layoutJob: Job | null;
  referenceKeys: string[];
  designId: string;
  productSystemId: string;
  revision: number;
  name: string | null;
  sourceType: Create['sourceType'];
  draft: Record<string, unknown> | null;
  layout: Record<string, unknown> | null;
  referenceAssetIds: string[];
  generationInput: Record<string, unknown> | null;
  conceptJobId: string | null;
  createdAt: Date;
  updatedAt: Date;
};
const fields = `id AS "designId",product_system_id AS "productSystemId",revision,name,source_type AS "sourceType",
draft,layout,reference_asset_ids AS "referenceAssetIds",generation_input AS "generationInput",
concept_job_id AS "conceptJobId",created_at AS "createdAt",updated_at AS "updatedAt",
  ARRAY(SELECT a.object_key FROM unnest(design_records.reference_asset_ids) WITH ORDINALITY AS r(asset_id,idx)
    JOIN design_concept_assets a ON a.id=r.asset_id AND a.user_id=design_records.user_id ORDER BY idx) AS "referenceKeys",
  (SELECT json_build_object('jobId',j.id,'status',j.status,'stage',j.stage,'reason',j.reason,'result',j.result)
    FROM design_layout_jobs j WHERE j.id=design_records.layout_job_id AND j.design_id=design_records.id AND j.user_id=design_records.user_id) AS "layoutJob"`;

export async function presentDraft(storage: Pick<ReturnType<typeof createStorage>, 'signDownload'>, draft: Draft) {
  const { referenceKeys, ...data } = draft;
  const referenceUrls = await Promise.all(referenceKeys.map(key => storage.signDownload(key, 900)));
  return { ...data, referenceUrls };
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
function fail(reason: string, statusCode = 409): never {
  throw Object.assign(new Error(reason), { reason, statusCode });
}
async function lockBrowser(db: pg.PoolClient, identity: Identity) {
  if (!identity.browser) return;
  const {
    rows: [browser],
  } = await db.query<Browser>(
    'SELECT id,user_id AS "userId",guest_hash AS "guestHash" FROM design_browsers WHERE token_hash=$1 FOR UPDATE',
    [hash(identity.browser)],
  );
  return browser;
}

export async function initializeBrowser(pool: pg.Pool, identity: Identity, activate: boolean) {
  return transaction(pool, async db => {
    const browser = await lockBrowser(db, identity);
    const user = identity.userId;
    if (!browser) {
      const token = randomBytes(32).toString('hex');
      const guest = randomBytes(32).toString('hex');
      await db.query('INSERT INTO design_browsers(token_hash,guest_hash,user_id) VALUES($1,$2,$3)', [hash(token), hash(guest), user]);
      return { token, guest };
    }
    if ((!user || !browser.userId) && hash(identity.guest ?? '') !== browser.guestHash) fail('DESIGN_BROWSER_REQUIRED');
    if (browser.userId === user) return;
    if (!activate) fail('DESIGN_DRAFT_NOT_EDITABLE');

    // A paused draft stays associated with its original browser. Invalidate every old tab on transition.
    const paused = user
      ? (
          await db.query<{ id: string }>(
            "SELECT id FROM design_records WHERE origin_browser_id=$1 AND user_id=$2 AND status='draft' AND browser_id IS NULL FOR UPDATE",
            [browser.id, user],
          )
        ).rows
      : [];
    if (browser.userId) {
      await db.query("UPDATE design_records SET browser_id=NULL,revision=revision+1 WHERE browser_id=$1 AND status='draft'", [browser.id]);
    } else {
      const claimed = await db.query(
        "UPDATE design_records SET user_id=$2,revision=revision+1 WHERE browser_id=$1 AND status='draft' AND user_id IS NULL",
        [browser.id, user],
      );
      if (claimed.rowCount && paused.length) fail('DESIGN_DRAFT_EXISTS');
    }
    if (paused[0]) await db.query('UPDATE design_records SET browser_id=$1,revision=revision+1 WHERE id=$2', [browser.id, paused[0].id]);
    await db.query('UPDATE design_browsers SET user_id=$2 WHERE id=$1', [browser.id, user]);
  });
}

function inBrowser<T>(pool: pg.Pool, identity: Identity, run: (db: pg.PoolClient, id: string) => Promise<T>) {
  return transaction(pool, async db => {
    const browser = await lockBrowser(db, identity);
    if (!browser || (!identity.userId && hash(identity.guest ?? '') !== browser.guestHash)) fail('DESIGN_BROWSER_REQUIRED');
    if (browser.userId !== identity.userId) fail('DESIGN_DRAFT_NOT_EDITABLE');
    return run(db, browser.id);
  });
}
const active = "browser_id=$1 AND user_id IS NOT DISTINCT FROM $2::uuid AND status='draft'";
export function getDraft(pool: pg.Pool, identity: Identity, id?: string) {
  if (!identity.browser && !id) return Promise.resolve(null);
  return inBrowser(pool, identity, async (db, browser) => {
    const {
      rows: [draft],
    } = await db.query<Draft>(`SELECT ${fields} FROM design_records WHERE ${active} AND ($3::uuid IS NULL OR id=$3)`, [
      browser,
      identity.userId,
      id,
    ]);
    if (!draft && id) fail('DESIGN_DRAFT_NOT_FOUND', 404);
    return draft ?? null;
  });
}

async function checkAssets(db: pg.PoolClient, user: string, ids: string[], conceptId?: string | null) {
  if (!ids.length) fail('BOOTH_PLAN_IMAGE_INVALID', 400);
  const assets = await db.query('SELECT id FROM design_concept_assets WHERE user_id=$1 AND id=ANY($2::uuid[]) FOR SHARE', [user, ids]);
  if (assets.rowCount !== ids.length) fail('RESOURCE_NOT_FOUND', 404);
  if (
    conceptId &&
    !(
      await db.query('SELECT id FROM design_concept_jobs WHERE user_id=$1 AND id=$2 AND selected_asset_id=ANY($3::uuid[]) FOR SHARE', [
        user,
        conceptId,
        ids,
      ])
    ).rowCount
  )
    fail('RESOURCE_NOT_FOUND', 404);
}

async function readActive(db: pg.PoolClient, browser: string, user: string, id: string) {
  const {
    rows: [draft],
  } = await db.query<Draft>(`SELECT ${fields} FROM design_records WHERE ${active} AND id=$3 FOR UPDATE`, [browser, user, id]);
  return draft ?? fail('DESIGN_DRAFT_NOT_EDITABLE');
}

export function createDraft(pool: pg.Pool, identity: Identity, input: Create) {
  return inBrowser(pool, identity, async (db, browser) => {
    const user = identity.userId;
    const ids = input.referenceAssetIds ?? [];
    if (!user && (input.sourceType !== 'blank' || ids.length || input.conceptJobId || input.generationInput)) fail('AUTH_REQUIRED', 401);
    const {
      rows: [existing],
    } = await db.query<Draft & { same: boolean }>(`SELECT ${fields},request_id=$3 AS same FROM design_records WHERE ${active}`, [
      browser,
      user,
      input.requestId,
    ]);
    if (existing) {
      const { same, ...draft } = existing;
      if (!same) fail('DESIGN_DRAFT_EXISTS');
      return draft;
    }
    const generate = input.sourceType === 'reference' || input.sourceType === 'concept';
    if (generate && user) {
      if ((input.sourceType === 'concept') !== Boolean(input.conceptJobId)) fail('INVALID_REQUEST', 400);
      await checkAssets(db, user, ids, input.conceptJobId);
      if (!input.generationInput || input.layout || input.draft) fail('INVALID_REQUEST', 400);
    } else if (ids.length || input.conceptJobId || input.generationInput || (input.sourceType === 'template' && !input.layout))
      fail('INVALID_REQUEST', 400);
    const system = await systemByCode(db, defaultDesignSystem.code);
    if (input.layout) system.provider.validateLayout?.(input.layout);
    const {
      rows: [draft],
    } = await db.query<Draft>(
      `INSERT INTO design_records
      (id,user_id,browser_id,origin_browser_id,request_id,status,saved_at,source_type,name,draft,layout,reference_asset_ids,generation_input,concept_job_id,product_system_id)
      VALUES($1,$2,$3,$3,$4,'draft',NULL,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT DO NOTHING RETURNING ${fields}`,
      [
        randomUUID(),
        user,
        browser,
        input.requestId,
        input.sourceType,
        input.name?.trim(),
        input.draft,
        input.layout,
        ids,
        input.generationInput,
        input.conceptJobId,
        system.id,
      ],
    );
    if (!draft) fail('DESIGN_DRAFT_NOT_EDITABLE');
    if (!generate || !user || !input.generationInput) return draft;
    await enqueueLayoutJob(db, {
      designId: draft.designId,
      userId: user,
      requestId: input.requestId,
      revision: draft.revision,
      assetIds: ids,
      dimensions: input.generationInput,
    });
    return readActive(db, browser, user, draft.designId);
  });
}

export function patchDraft(pool: pg.Pool, identity: Identity, id: string, input: Changes & { revision: number }) {
  return inBrowser(pool, identity, async (db, browser) => {
    if (input.layout) defaultDesignSystem.validateLayout?.(input.layout);
    const {
      rows: [draft],
    } = await db.query<Draft>(
      `UPDATE design_records SET name=coalesce($5,name),draft=coalesce($6,draft),
      layout=coalesce($7,layout),revision=revision+1,updated_at=clock_timestamp()
      WHERE ${active} AND id=$3 AND revision=$4
      AND NOT EXISTS(SELECT 1 FROM design_layout_jobs j WHERE j.id=design_records.layout_job_id AND j.status IN ('pending','generating'))
      RETURNING ${fields}`,
      [browser, identity.userId, id, input.revision, input.name?.trim(), input.draft, input.layout],
    );
    if (draft) return draft;
    const current = await db.query(`SELECT revision FROM design_records WHERE ${active} AND id=$3`, [browser, identity.userId, id]);
    if (current.rows[0]?.revision === input.revision) fail('DESIGN_DRAFT_GENERATING');
    fail(current.rowCount ? 'DESIGN_DRAFT_CONFLICT' : 'DESIGN_DRAFT_NOT_EDITABLE');
  });
}

type Retry = { revision: number; requestId: string; referenceAssetIds: string[]; generationInput: Dimensions };
export function retryLayout(pool: pg.Pool, identity: Identity, id: string, input: Retry) {
  return inBrowser(pool, identity, async (db, browser) => {
    const user = identity.userId ?? fail('AUTH_REQUIRED', 401);
    const draft = await readActive(db, browser, user, id);
    if (!['reference', 'concept'].includes(draft.sourceType)) fail('DESIGN_DRAFT_NOT_EDITABLE');
    const {
      rows: [previous],
    } = await db.query<{ id: string }>('SELECT id FROM design_layout_jobs WHERE design_id=$1 AND request_id=$2', [id, input.requestId]);
    if (previous) {
      if (previous.id !== draft.layoutJob?.jobId) fail('DESIGN_DRAFT_CONFLICT');
      return draft;
    }
    if (input.revision !== draft.revision) fail('DESIGN_DRAFT_CONFLICT');
    if (draft.layoutJob && ['pending', 'generating'].includes(draft.layoutJob.status)) fail('DESIGN_DRAFT_GENERATING');
    // A later selection in the concept gallery must not invalidate the original draft's inputs.
    const sameSelection = draft.referenceAssetIds.every(asset => input.referenceAssetIds.includes(asset));
    await checkAssets(db, user, input.referenceAssetIds, sameSelection ? null : draft.conceptJobId);
    await db.query(
      `UPDATE design_records SET generation_input=$2, reference_asset_ids=$3,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1`,
      [id, input.generationInput, input.referenceAssetIds],
    );
    await enqueueLayoutJob(db, {
      designId: id,
      userId: user,
      requestId: input.requestId,
      revision: draft.revision + 1,
      assetIds: input.referenceAssetIds,
      dimensions: input.generationInput,
    });
    return readActive(db, browser, user, id);
  });
}

export function cancelLayout(pool: pg.Pool, identity: Identity, id: string, jobId: string, revision: number) {
  return inBrowser(pool, identity, async (db, browser) => {
    const user = identity.userId ?? fail('AUTH_REQUIRED', 401);
    const draft = await readActive(db, browser, user, id);
    if (draft.revision !== revision || draft.layoutJob?.jobId !== jobId) fail('DESIGN_DRAFT_CONFLICT');
    if (draft.layoutJob.status === 'cancelled') return draft;
    const result = await db.query(
      `UPDATE design_layout_jobs SET status='cancelled',stage=NULL,updated_at=clock_timestamp()
     WHERE id=$1 AND design_id=$2 AND status IN ('pending','generating')`,
      [jobId, id],
    );
    if (!result.rowCount) fail('DESIGN_DRAFT_CONFLICT');
    await db.query('DELETE FROM design_layout_job_outbox WHERE job_id=$1', [jobId]);
    return readActive(db, browser, user, id);
  });
}

export function layoutProgress(pool: pg.Pool, identity: Identity, id: string, jobId: string) {
  return inBrowser(pool, identity, async (db, browser) => {
    const {
      rows: [job],
    } = await db.query<Pick<Job, 'status' | 'stage' | 'reason'>>(
      `SELECT j.status,j.stage,j.reason FROM design_layout_jobs j JOIN design_records d ON d.layout_job_id=j.id AND d.id=j.design_id
     WHERE d.browser_id=$1 AND d.user_id=$2 AND d.status='draft' AND d.id=$3 AND j.id=$4 AND j.user_id=d.user_id`,
      [browser, identity.userId, id, jobId],
    );
    return job ?? fail('DESIGN_DRAFT_NOT_FOUND', 404);
  });
}
