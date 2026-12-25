import type pg from 'pg';
import { transaction } from '../../../infra/database.js';
export type Snapshot = { schemaVersion: number; settings: unknown };
export type Db = pg.Pool | pg.PoolClient;
export type Version = Snapshot & { version: number; description: string; createdAt: Date; createdBy: string | null };
export type Draft = Snapshot & { baseVersion: number; revision: number; description: string };
export type Expected = { expectedVersion: number; expectedRevision: number };

const fields = `v.version,v.settings,v.schema_version AS "schemaVersion",v.description,v.created_at AS "createdAt",a.username AS "createdBy"`;
const draftFields = 'base_version AS "baseVersion",revision,settings,schema_version AS "schemaVersion",description';
export function missing(): never {
  throw Object.assign(new Error('Rule or layout not found'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
}

export async function versions(db: Db, id: string, version?: number, latest = false) {
  const { rows } = await db.query<Version>(
    `SELECT ${fields} FROM design_bom_rule_versions v
 LEFT JOIN admins a ON a.id=v.created_by
 WHERE v.product_system_id=$3 AND ($1::integer IS NULL OR v.version=$1)
 ORDER BY v.version DESC LIMIT $2`,
    [version ?? null, latest ? 1 : null, id],
  );
  return rows;
}
export async function currentRules(db: Db, id: string, version?: number) {
  const row = (await versions(db, id, version, true))[0];
  if (row) return row;
  if (version !== undefined) return missing();
  throw Object.assign(new Error('Rules not initialized'), { statusCode: 409, reason: 'DESIGN_BOM_RULES_UNINITIALIZED' });
}
export async function draft(db: Db, id: string) {
  return (await db.query<Draft>(`SELECT ${draftFields} FROM design_bom_rule_drafts WHERE product_system_id=$1`, [id])).rows[0] ?? null;
}
export function locked<T>(pool: pg.Pool, id: string, run: (client: pg.PoolClient) => Promise<T>) {
  return transaction(pool, async client => {
    const row = await client.query('SELECT id FROM dictionary_items WHERE id=$1 AND enabled FOR NO KEY UPDATE', [id]);
    if (!row.rowCount) missing();
    return run(client);
  });
}
// Serialize edits per product. A generated revision also prevents stale writes after discard and re-creation.
export function withRules<T>(
  pool: pg.Pool,
  id: string,
  expected: Expected,
  run: (client: pg.PoolClient, id: string, current: Version, saved: Draft | null) => Promise<T>,
) {
  return locked(pool, id, async client => {
    const current = await currentRules(client, id);
    const saved = await draft(client, id);
    if (
      current.version !== expected.expectedVersion ||
      (saved?.revision ?? 0) !== expected.expectedRevision ||
      (saved && saved.baseVersion !== current.version)
    )
      throw Object.assign(new Error('Rule revision changed'), { statusCode: 409, reason: 'REVISION_CONFLICT' });
    return run(client, id, current, saved);
  });
}

type Write = Snapshot & { description: string; skus: readonly string[] };
export async function writeDraft(client: pg.PoolClient, id: string, baseVersion: number, admin: string, input: Write) {
  const result = await client.query<Draft>(
    `INSERT INTO design_bom_rule_drafts(product_system_id,base_version,settings,description,updated_by,schema_version,referenced_skus)
 VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(product_system_id) DO UPDATE SET
 revision=DEFAULT,settings=excluded.settings,description=excluded.description,updated_by=excluded.updated_by,updated_at=clock_timestamp(),
 schema_version=excluded.schema_version,referenced_skus=excluded.referenced_skus
 RETURNING ${draftFields}`,
    [id, baseVersion, input.settings, input.description, admin, input.schemaVersion, input.skus],
  );
  return result.rows[0]!;
}
export async function discard(client: pg.PoolClient, id: string) {
  await client.query('DELETE FROM design_bom_rule_drafts WHERE product_system_id=$1', [id]);
  return true;
}

export async function insertVersion(
  client: pg.PoolClient,
  id: string,
  version: number,
  input: Write,
  admin: string,
  review: object | null,
) {
  await client.query(
    `INSERT INTO design_bom_rule_versions(product_system_id,version,settings,description,created_by,schema_version,referenced_skus,publication_review)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, version, input.settings, input.description, admin, input.schemaVersion, input.skus, review],
  );
  return currentRules(client, id);
}
