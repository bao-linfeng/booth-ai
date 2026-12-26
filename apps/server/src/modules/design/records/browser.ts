import type pg from 'pg';
import { createHash } from 'node:crypto';
export type Identity = { browser?: string; guest?: string; userId: string | null };
type Browser = { id: string; userId: string | null; guestHash: string };
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export function fail(reason: string, statusCode = 409): never {
  throw Object.assign(new Error(reason), { reason, statusCode });
}
export async function lockBrowser(db: pg.PoolClient, identity: Identity) {
  if (!identity.browser) return;
  const {
    rows: [browser],
  } = await db.query<Browser>(
    'SELECT id,user_id AS "userId",guest_hash AS "guestHash" FROM design_browsers WHERE token_hash=$1 FOR UPDATE',
    [hash(identity.browser)],
  );
  return browser;
}

export const active = "browser_id=$1 AND user_id IS NOT DISTINCT FROM $2::uuid AND status='draft'";
export type DraftAccess = { browser?: string; revision: number };

export async function lockDraftRevision(db: pg.PoolClient, id: string, userId: string, access: DraftAccess) {
  const browser = await lockBrowser(db, { userId, browser: access.browser });
  if (!browser || browser.userId !== userId) fail('DESIGN_DRAFT_NOT_EDITABLE');
  const row = await db.query<{ revision: number }>(`SELECT revision FROM design_records WHERE ${active} AND id=$3 FOR UPDATE`, [
    browser.id,
    userId,
    id,
  ]);
  if (!row.rows[0]) fail('DESIGN_DRAFT_NOT_EDITABLE');
  if (row.rows[0].revision !== access.revision) fail('DESIGN_DRAFT_CONFLICT');
}

export async function artifactOwner(pool: pg.Pool, id: string, browser?: string) {
  const design = await pool.query<{ ownerId: string }>(
    `SELECT user_id AS "ownerId" FROM design_records d WHERE d.id=$1 AND (d.status='saved'
       OR (d.status='draft' AND EXISTS(SELECT 1 FROM design_browsers b WHERE b.id=d.browser_id AND b.user_id=d.user_id AND b.token_hash=$2)))`,
    [id, browser ? hash(browser) : null],
  );
  return design.rows[0];
}
