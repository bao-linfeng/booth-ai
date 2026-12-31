import { hasImages, prepareAssets, copyAssets, hydrateAssets, assetLink, type AssetStorage } from './assets.js';
import { active, fail, hash, lockBrowser, type Identity } from './browser.js';
import { attachDraftModels } from '../models/model-jobs.js';
import { randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { transaction } from '../../../infra/database.js';
import type { createStorage } from '../../../infra/storage.js';
import { enqueueLayoutJob } from '../layouts/jobs.js';
import { defaultDesignSystem, registry, resolveDesignSystem, systemByCode } from '../product-systems/index.js';

type Dimensions = { width: number; depth: number; height: number; storageCorner: string };
type Job = {
  jobId: string;
  status: 'pending' | 'generating' | 'succeeded' | 'failed' | 'cancelled';
  stage: string | null;
  reason: string | null;
  result: Record<string, unknown> | null;
};
type Changes = { name?: string; layout?: Record<string, unknown>; draft?: Record<string, unknown> };
type Create = Changes & {
  requestId: string;
  sourceType: 'blank' | 'template' | 'reference' | 'concept';
  referenceAssetIds?: string[];
  generationInput?: Dimensions;
  conceptJobId?: string;
};
type History = { requestId: string; sourceType: 'history'; sourceDesignId: string };
type SchemeTemplate = {
  name: string;
  productSystemId: string;
  draft: Record<string, unknown>;
  layout: Record<string, unknown>;
  schemeRevision: number;
  templateRevision: number;
  contentHash: string;
};
type Scheme = {
  requestId: string;
  sourceType: 'scheme';
  schemeCode: string;
  preflightTemplate: (pool: pg.Pool, code: string) => Promise<SchemeTemplate>;
  loadTemplate: (db: pg.PoolClient, code: string) => Promise<SchemeTemplate>;
};
type Finish = { revision: number; action: 'save' | 'discard'; name?: string; target?: 'new' | 'update' };
type Draft = {
  layoutJob: Job | null;
  referenceKeys: string[];
  designId: string;
  productSystemId: string;
  productSystemLabel: string;
  productSystemValue: string;
  revision: number;
  name: string | null;
  sourceType: Create['sourceType'] | 'history';
  sourceDesignId: string | null;
  draft: Record<string, unknown> | null;
  layout: Record<string, unknown> | null;
  referenceAssetIds: string[];
  generationInput: Record<string, unknown> | null;
  conceptJobId: string | null;
  createdAt: Date;
  updatedAt: Date;
};
const fields = `id AS "designId",product_system_id AS "productSystemId",revision,name,source_type AS "sourceType",source_design_id AS "sourceDesignId",
  (SELECT ps.item_value FROM dictionary_items ps WHERE ps.id=design_records.product_system_id) AS "productSystemValue",
  (SELECT ps.item_label FROM dictionary_items ps WHERE ps.id=design_records.product_system_id) AS "productSystemLabel",
draft,layout,reference_asset_ids AS "referenceAssetIds",generation_input AS "generationInput",
concept_job_id AS "conceptJobId",created_at AS "createdAt",updated_at AS "updatedAt",
  ARRAY(SELECT a.object_key FROM unnest(design_records.reference_asset_ids) WITH ORDINALITY AS r(asset_id,idx)
    JOIN design_concept_assets a ON a.id=r.asset_id AND a.user_id=design_records.user_id ORDER BY idx) AS "referenceKeys",
  (SELECT json_build_object('jobId',j.id,'status',j.status,'stage',j.stage,'reason',j.reason,'result',j.result)
    FROM design_layout_jobs j WHERE j.id=design_records.layout_job_id AND j.design_id=design_records.id AND j.user_id=design_records.user_id) AS "layoutJob"`;

export async function presentDraft(
  pool: pg.Pool,
  storage: Pick<ReturnType<typeof createStorage>, 'signDownload' | 'getBuffer'>,
  draft: Draft,
) {
  const { referenceKeys, productSystemValue, ...data } = draft;
  const productSystemCode = registry.lookup(productSystemValue)?.code ?? null;
  const referenceUrls = await Promise.all(referenceKeys.map(key => storage.signDownload(key, 900)));
  return { ...data, productSystemCode, draft: await hydrateAssets(pool, storage, draft.designId, draft.draft), referenceUrls };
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

export function getDraftSystem(pool: pg.Pool, identity: Identity, id: string) {
  return inBrowser(pool, identity, async (db, browser) => {
    const { rows } = await db.query<{ id: string; value: string }>(
      `SELECT i.id, i.item_value AS value FROM dictionary_items i
       JOIN dictionaries dict ON dict.id=i.dictionary_id AND dict.code='product_system'
       WHERE i.id=(SELECT product_system_id FROM design_records WHERE ${active} AND id=$3)`,
      [browser, identity.userId, id],
    );
    const item = rows[0] ?? fail('DESIGN_DRAFT_NOT_FOUND', 404);
    const provider = resolveDesignSystem(item.value);
    return { id: item.id, code: provider.code, provider };
  });
}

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

async function readActive(db: pg.PoolClient, browser: string, user: string | null, id: string) {
  const {
    rows: [draft],
  } = await db.query<Draft>(`SELECT ${fields} FROM design_records WHERE ${active} AND id=$3 FOR UPDATE`, [browser, user, id]);
  return draft ?? fail('DESIGN_DRAFT_NOT_EDITABLE');
}

type LinkStorage = Pick<ReturnType<typeof createStorage>, 'signDownload' | 'signDownloadWithName'>;
export async function uploadAsset(
  pool: pg.Pool,
  identity: Identity,
  storage: AssetStorage & LinkStorage,
  id: string,
  input: { revision: number; image: string; checksum: string },
) {
  if (!input.image.startsWith('data:image/')) fail('BOOTH_PLAN_IMAGE_INVALID', 400);
  await checkRevision(pool, identity, id, input.revision);
  const prepared = await prepareAssets(pool, storage, id, { image: input.image }, input.checksum);
  const assetId = prepared.ids[0]!;
  return inBrowser(pool, identity, async (db, browser) => {
    const current = await readActive(db, browser, identity.userId, id);
    if (current.revision !== input.revision) fail('DESIGN_DRAFT_CONFLICT');
    await prepared.commit(db, current.revision, true);
    return assetLink(db, storage, id, assetId, false);
  });
}

export async function designAssetLink(
  pool: pg.Pool,
  identity: Identity,
  storage: LinkStorage,
  id: string,
  assetId: string,
  download: boolean,
) {
  if (
    identity.userId &&
    (await pool.query("SELECT 1 FROM design_records WHERE id=$1 AND user_id=$2 AND status='saved'", [id, identity.userId])).rowCount
  )
    return assetLink(pool, storage, id, assetId, download);
  return inBrowser(pool, identity, async (db, browser) => {
    await readActive(db, browser, identity.userId, id);
    return assetLink(db, storage, id, assetId, download);
  });
}

async function checkRevision(pool: pg.Pool, identity: Identity, id: string, revision: number) {
  const current = await getDraft(pool, identity, id);
  if (current?.revision !== revision) fail('DESIGN_DRAFT_CONFLICT');
  resolveDesignSystem(current.productSystemValue);
}

export async function createDraft(
  pool: pg.Pool,
  identity: Identity,
  input: Create | History | Scheme,
  replace?: Finish & { designId: string },
  storage?: AssetStorage,
) {
  const newId = randomUUID();
  const initial = 'draft' in input ? input.draft : undefined;
  let prepared: Awaited<ReturnType<typeof prepareAssets>> | undefined;
  let preview: SchemeTemplate | undefined;
  if (input.sourceType === 'scheme' || (initial && hasImages(initial))) {
    const current = await getDraft(pool, identity);
    if (!identity.browser) fail('DESIGN_BROWSER_REQUIRED');
    if (!identity.userId && input.sourceType !== 'blank') fail('AUTH_REQUIRED', 401);
    if (input.sourceType === 'scheme') {
      // Replays and conflicting switches should not upload another copy of the images.
      if (current?.designId === replace?.designId && current?.revision === replace?.revision) {
        preview = await input.preflightTemplate(pool, input.schemeCode);
        if (hasImages(preview.draft)) prepared = await prepareAssets(pool, storage, newId, preview.draft);
      }
    } else if (initial && (!current || replace)) prepared = await prepareAssets(pool, storage, newId, initial);
  }
  return inBrowser(pool, identity, async (db, browser) => {
    const user = identity.userId;
    if (!user && input.sourceType !== 'blank') fail('AUTH_REQUIRED', 401);
    const {
      rows: [existing],
    } = await db.query<Draft & { same: boolean }>(
      // A retry after losing the replacement response may only know the new draft's request ID.
      `SELECT ${fields},request_id=$3 AND ($4::uuid IS NULL OR replaced_design_id=$4)
        AND ($5::text IS NULL OR (source_type='template' AND source_scheme_code=$5)) AS same FROM design_records WHERE ${active}`,
      [browser, user, input.requestId, replace?.designId, input.sourceType === 'scheme' ? input.schemeCode : null],
    );
    if (existing) {
      const { same, ...draft } = existing;
      if (same) return draft;
      if (!replace) fail('DESIGN_DRAFT_EXISTS');
    }
    if (initial && hasImages(initial) && !prepared) fail('DESIGN_DRAFT_CONFLICT');
    if (replace) await finish(db, browser, user, replace.designId, replace);
    if (input.sourceType === 'scheme') {
      if (!preview) fail('DESIGN_DRAFT_CONFLICT');
      const template = await input.loadTemplate(db, input.schemeCode);
      if (
        preview.contentHash !== template.contentHash ||
        preview.schemeRevision !== template.schemeRevision ||
        preview.templateRevision !== template.templateRevision
      )
        fail('DESIGN_TEMPLATE_UNAVAILABLE');
      const { rows } = await db.query<Draft>(
        `INSERT INTO design_records
          (id,user_id,browser_id,origin_browser_id,request_id,status,saved_at,source_type,name,draft,layout,product_system_id,
            replaced_design_id,source_scheme_code,source_scheme_revision,source_template_revision)
          VALUES ($1,$2,$3,$3,$4,'draft',NULL,'template',$5,$6,$7,$8,$9,$10,$11,$12)
          ON CONFLICT DO NOTHING RETURNING ${fields}`,
        [
          newId,
          user,
          browser,
          input.requestId,
          template.name,
          prepared?.data ?? template.draft,
          template.layout,
          template.productSystemId,
          replace?.designId,
          input.schemeCode,
          template.schemeRevision,
          template.templateRevision,
        ],
      );
      const created = rows[0] ?? fail('DESIGN_DRAFT_NOT_EDITABLE');
      if (prepared) await prepared.commit(db, created.revision);
      return created;
    }
    if (input.sourceType === 'history') {
      const copy = await db.query<{ id: string }>(
        `INSERT INTO design_records
        (id,user_id,browser_id,origin_browser_id,request_id,status,saved_at,source_type,source_design_id,source_revision,
          name,draft,layout,reference_asset_ids,generation_input,concept_job_id,background_job_id,product_system_id,replaced_design_id,
          source_scheme_code,source_scheme_revision,source_template_revision)
        SELECT gen_random_uuid(),user_id,$1,$1,$2,'draft',NULL,'history',id,revision,
          name,CASE WHEN background_job_id IS NULL THEN draft ELSE jsonb_set(draft,'{backgroundJobId}',to_jsonb(background_job_id)) END,
          layout,reference_asset_ids,generation_input,concept_job_id,background_job_id,product_system_id,$5,
          source_scheme_code,source_scheme_revision,source_template_revision
        FROM design_records WHERE id=$3 AND user_id=$4 AND status='saved' AND NOT archived AND draft IS NOT NULL FOR SHARE
        ON CONFLICT DO NOTHING RETURNING id`,
        [browser, input.requestId, input.sourceDesignId, user, replace?.designId],
      );
      if (!copy.rows[0]) fail('RESOURCE_NOT_FOUND', 404);
      const edited = await readActive(db, browser, user, copy.rows[0].id);
      await copyAssets(db, input.sourceDesignId, edited.designId, edited.revision, edited.draft);
      return edited;
    }
    const ids = input.referenceAssetIds ?? [];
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
      (id,user_id,browser_id,origin_browser_id,request_id,status,saved_at,source_type,name,draft,layout,reference_asset_ids,generation_input,concept_job_id,product_system_id,replaced_design_id)
      VALUES($1,$2,$3,$3,$4,'draft',NULL,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      ON CONFLICT DO NOTHING RETURNING ${fields}`,
      [
        newId,
        user,
        browser,
        input.requestId,
        input.sourceType,
        input.name?.trim(),
        prepared?.data ?? input.draft,
        input.layout,
        ids,
        input.generationInput,
        input.conceptJobId,
        system.id,
        replace?.designId,
      ],
    );
    if (!draft) fail('DESIGN_DRAFT_NOT_EDITABLE');
    if (prepared) await prepared.commit(db, draft.revision);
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

export async function patchDraft(
  pool: pg.Pool,
  identity: Identity,
  id: string,
  input: Changes & { revision: number },
  storage?: AssetStorage,
) {
  let prepared: Awaited<ReturnType<typeof prepareAssets>> | undefined;
  if (input.draft && hasImages(input.draft)) {
    await checkRevision(pool, identity, id, input.revision);
    prepared = await prepareAssets(pool, storage, id, input.draft);
  }
  return inBrowser(pool, identity, async (db, browser) => {
    const activeDraft = await readActive(db, browser, identity.userId, id);
    const system = resolveDesignSystem(activeDraft.productSystemValue);
    if (input.layout) system.validateLayout?.(input.layout);
    const {
      rows: [draft],
    } = await db.query<Draft>(
      `UPDATE design_records SET name=coalesce($5,name),draft=coalesce($6,draft),
      layout=coalesce($7,layout),revision=revision+1,updated_at=clock_timestamp()
      WHERE ${active} AND id=$3 AND revision=$4
      AND NOT EXISTS(SELECT 1 FROM design_layout_jobs j WHERE j.id=design_records.layout_job_id AND j.status IN ('pending','generating'))
      RETURNING ${fields}`,
      [browser, identity.userId, id, input.revision, input.name?.trim(), prepared?.data ?? input.draft, input.layout],
    );
    if (draft) {
      if (input.draft) {
        if (prepared) await prepared.commit(db, draft.revision);
        await db.query('DELETE FROM design_asset_refs WHERE design_id=$1 AND revision<>$2', [id, draft.revision]);
      }
      return draft;
    }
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
    resolveDesignSystem(draft.productSystemValue);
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

export function finishDraft(pool: pg.Pool, identity: Identity, id: string, input: Finish) {
  return inBrowser(pool, identity, (db, browser) => finish(db, browser, identity.userId, id, input));
}

async function finish(db: pg.PoolClient, browser: string, user: string | null, id: string, input: Finish) {
  const current = await readActive(db, browser, user, id);
  if (current.revision !== input.revision) fail('DESIGN_DRAFT_CONFLICT');
  if (input.action === 'discard') {
    if (current.layoutJob) {
      await db.query(
        `UPDATE design_layout_jobs SET status='cancelled',stage=NULL,updated_at=clock_timestamp()
        WHERE id=$1 AND status IN ('pending','generating')`,
        [current.layoutJob.jobId],
      );
      await db.query('DELETE FROM design_layout_job_outbox WHERE job_id=$1', [current.layoutJob.jobId]);
    }
    await release(db, id);
    return { designId: id, revision: current.revision + 1 };
  }
  if (!user) fail('AUTH_REQUIRED', 401);
  resolveDesignSystem(current.productSystemValue);
  const name = input.name?.trim();
  if (!name || !input.target) fail('INVALID_REQUEST', 400);
  if (current.layoutJob && ['pending', 'generating'].includes(current.layoutJob.status)) fail('DESIGN_DRAFT_GENERATING');
  // A newly generated plan can be saved before the editor has normalized it.
  if (!current.layout && !(current.draft?.plan && (current.layoutJob?.status === 'succeeded' || current.sourceType === 'history')))
    fail('DESIGN_DRAFT_LAYOUT_REQUIRED');
  const background = current.draft?.backgroundJobId;
  if (
    background != null &&
    (typeof background !== 'string' ||
      !(await db.query('SELECT id FROM design_background_jobs WHERE id::text=$1 AND user_id=$2 FOR SHARE', [background, user])).rowCount)
  )
    fail('RESOURCE_NOT_FOUND', 404);
  const update = input.target === 'update';
  const saved = await db.query<{ designId: string; revision: number }>(
    `UPDATE design_records d SET name=$2,layout=c.layout,draft=coalesce(c.draft,'{}'::jsonb),
      concept_job_id=c.concept_job_id,background_job_id=$3,
      status='saved',browser_id=NULL,saved_at=clock_timestamp(),updated_at=clock_timestamp(),revision=d.revision+1
      FROM design_records c WHERE c.id=$1 AND d.user_id=c.user_id AND ${
        update
          ? "c.source_type='history' AND d.status='saved' AND NOT d.archived AND d.id=c.source_design_id AND d.revision=c.source_revision"
          : 'd.id=c.id'
      }
      RETURNING d.id AS "designId",d.revision`,
    [id, name, background],
  );
  const record = saved.rows[0] ?? fail('DESIGN_RECORD_CONFLICT');
  await copyAssets(db, id, record.designId, record.revision, current.draft);
  if (!update) await db.query('DELETE FROM design_asset_refs WHERE design_id=$1 AND revision<>$2', [id, record.revision]);
  // Keep existing versions intact. Append the edited copy's artifacts under the saved identifier.
  await attachDraftModels(db, id, current.revision, record);
  await db.query(
    `UPDATE design_render_versions SET design_id=$2,design_revision=$3,
     revision=revision+CASE WHEN $1=$2 THEN 0 ELSE (SELECT coalesce(max(revision),0) FROM design_render_versions WHERE design_id=$2) END
     WHERE design_id=$1 AND design_revision=$4`,
    [id, record.designId, record.revision, current.revision],
  );
  if (update) await release(db, id);
  return record;
}

async function release(db: pg.PoolClient, id: string) {
  await db.query('DELETE FROM design_asset_refs WHERE design_id=$1', [id]);
  await db.query(
    `UPDATE design_records SET status='discarded',browser_id=NULL,discarded_at=clock_timestamp(),
    revision=revision+1,updated_at=clock_timestamp() WHERE id=$1`,
    [id],
  );
}
