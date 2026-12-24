import type pg from 'pg';
import { transaction } from '../../../infra/database.js';
import { defaultFs62BomRules, type Fs62BomRuleSettings as Settings } from '../product-systems/fs62/bom-rules.js';

type Db = pg.Pool | pg.PoolClient;
type Version = { version: number; settings: Settings; description: string; createdAt: Date; createdBy: string | null };
type Draft = { baseVersion: number; revision: number; settings: Settings; description: string };
export type Expected = { expectedVersion: number; expectedRevision: number };

const system = `FROM dictionary_items i JOIN dictionaries dict ON dict.id=i.dictionary_id
 WHERE dict.code='product_system' AND i.item_value IN ('fs62_fabric','FS62布框')`;
const fields = `v.version,v.settings,v.description,v.created_at AS "createdAt",a.username AS "createdBy"`;
const draftFields = 'base_version AS "baseVersion",revision,settings,description';
export function missing(): never {
  throw Object.assign(new Error('Rule or layout not found'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
}

export async function versions(db: Db, version?: number, latest = false) {
  const { rows } = await db.query<Version>(
    `SELECT ${fields} FROM design_bom_rule_versions v
 LEFT JOIN admins a ON a.id=v.created_by
 WHERE v.product_system_id=(SELECT i.id ${system}) AND ($1::integer IS NULL OR v.version=$1)
 ORDER BY v.version DESC LIMIT $2`,
    [version ?? null, latest ? 1 : null],
  );
  // Old snapshots are immutable. Expand their original six parameters only for viewing and restoration.
  return rows.map(row => (row.settings.frames ? row : { ...row, settings: { ...defaultFs62BomRules.settings, ...row.settings } }));
}
export async function currentRules(db: Db, version?: number) {
  return (await versions(db, version, true))[0] ?? missing();
}
export async function draft(db: Db) {
  const result = await db.query<Draft>(`SELECT ${draftFields} FROM design_bom_rule_drafts WHERE product_system_id=(SELECT i.id ${system})`);
  return result.rows[0] ?? null;
}

// Serialize edits per product. A generated revision also prevents stale writes after discard and re-creation.
export function withRules<T>(
  pool: pg.Pool,
  expected: Expected,
  run: (client: pg.PoolClient, id: string, current: Version, saved: Draft | null) => Promise<T>,
) {
  return transaction(pool, async client => {
    const id = (await client.query<{ id: string }>(`SELECT i.id ${system} FOR NO KEY UPDATE OF i`)).rows[0]?.id ?? missing();
    const current = await currentRules(client);
    const saved = await draft(client);
    if (
      current.version !== expected.expectedVersion ||
      (saved?.revision ?? 0) !== expected.expectedRevision ||
      (saved && saved.baseVersion !== current.version)
    )
      throw Object.assign(new Error('Rule revision changed'), { statusCode: 409, reason: 'REVISION_CONFLICT' });
    return run(client, id, current, saved);
  });
}

export function saveDraft(pool: pg.Pool, expected: Expected, admin: string, input: Pick<Draft, 'settings' | 'description'> | number) {
  return withRules(pool, expected, async (client, id, current) => {
    const { settings, description } =
      typeof input === 'number' ? { settings: (await currentRules(client, input)).settings, description: `恢复自 v${input}` } : input;
    const result = await client.query<Draft>(
      `INSERT INTO design_bom_rule_drafts(product_system_id,base_version,settings,description,updated_by)
 VALUES($1,$2,$3,$4,$5) ON CONFLICT(product_system_id) DO UPDATE SET
 revision=DEFAULT,settings=excluded.settings,description=excluded.description,updated_by=excluded.updated_by,updated_at=clock_timestamp()
 RETURNING ${draftFields}`,
      [id, current.version, settings, description, admin],
    );
    return result.rows[0]!;
  });
}

export async function discard(client: pg.PoolClient, id: string) {
  await client.query('DELETE FROM design_bom_rule_drafts WHERE product_system_id=$1', [id]);
  return true;
}

export async function publish(client: pg.PoolClient, id: string, saved: Draft, admin: string) {
  await client.query(
    `INSERT INTO design_bom_rule_versions(product_system_id,version,settings,description,created_by)
 VALUES($1,$2,$3,$4,$5)`,
    [id, saved.baseVersion + 1, saved.settings, saved.description, admin],
  );
  await discard(client, id);
  return currentRules(client);
}
