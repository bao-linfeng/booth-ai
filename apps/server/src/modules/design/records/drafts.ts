import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { transaction } from '../../../infra/database.js';
import { defaultDesignSystem, systemByCode } from '../product-systems/index.js';

type Identity = { browser?: string; guest?: string; userId: string | null };
type Browser = { id: string; userId: string | null; guestHash: string };
type Changes = { name?: string; layout?: Record<string, unknown>; draft?: Record<string, unknown> };
type Create = Changes & {
  requestId: string;
  sourceType: 'blank' | 'template' | 'reference' | 'concept';
  referenceAssetIds?: string[];
  generationInput?: Record<string, unknown>;
  conceptJobId?: string;
};
type Draft = {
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
concept_job_id AS "conceptJobId",created_at AS "createdAt",updated_at AS "updatedAt"`;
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
    if (
      (input.sourceType === 'reference' && !ids.length) ||
      (input.sourceType === 'concept' && (!input.conceptJobId || !ids.length)) ||
      (input.sourceType === 'template' && !input.layout)
    )
      fail('INVALID_REQUEST', 400);
    if (
      ids.length &&
      (await db.query('SELECT id FROM design_concept_assets WHERE user_id=$1 AND id=ANY($2::uuid[])', [user, ids])).rowCount !== ids.length
    )
      fail('RESOURCE_NOT_FOUND', 404);
    if (
      input.conceptJobId &&
      !(await db.query('SELECT id FROM design_concept_jobs WHERE user_id=$1 AND id=$2', [user, input.conceptJobId])).rowCount
    )
      fail('RESOURCE_NOT_FOUND', 404);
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
    return draft ?? fail('DESIGN_DRAFT_NOT_EDITABLE');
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
      WHERE ${active} AND id=$3 AND revision=$4 RETURNING ${fields}`,
      [browser, identity.userId, id, input.revision, input.name?.trim(), input.draft, input.layout],
    );
    if (draft) return draft;
    const current = await db.query(`SELECT id FROM design_records WHERE ${active} AND id=$3`, [browser, identity.userId, id]);
    fail(current.rowCount ? 'DESIGN_DRAFT_CONFLICT' : 'DESIGN_DRAFT_NOT_EDITABLE');
  });
}
