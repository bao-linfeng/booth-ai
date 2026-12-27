import { isDeepStrictEqual } from 'node:util';
import type pg from 'pg';
import { transaction } from '../../../infra/database.js';
import type { createStorage } from '../../../infra/storage.js';
import { type AssetStorage, hasAssetRefs, hydrateAssets, prepareAssets } from './assets.js';

type Draft = Record<string, unknown>;
type Mode = 'preview' | 'apply' | 'cleanup' | 'prune';
type Storage = AssetStorage & Pick<ReturnType<typeof createStorage>, 'delete'>;
const candidates = `SELECT id,revision FROM design_records
  WHERE status IN ('draft','saved') AND jsonb_path_exists(draft, '$.** ? (@ starts with "data:image/")')`;
const orphan = `a.created_at < now() - interval '24 hours'
  AND NOT EXISTS (SELECT 1 FROM design_asset_refs r WHERE r.asset_id=a.id)`;
const sources = {
  preview: candidates,
  apply: candidates,
  cleanup: 'SELECT design_id AS id,revision FROM design_asset_backfills',
  prune: `SELECT a.id,0 AS revision FROM design_assets a WHERE ${orphan}
          UNION ALL SELECT asset_id,0 FROM design_asset_deletions`,
};

async function migrate(pool: pg.Pool, storage: AssetStorage, id: string, revision: number) {
  const {
    rows: [record],
  } = await pool.query<{ draft: Draft }>("SELECT draft FROM design_records WHERE id=$1 AND revision=$2 AND status IN ('draft','saved')", [
    id,
    revision,
  ]);
  if (!record || hasAssetRefs(record.draft)) throw new Error('Expected an inline design');
  const prepared = await prepareAssets(pool, storage, id, record.draft);
  if (!prepared.ids.length) throw new Error('No images found');
  // A concurrent edit leaves the upload unreferenced for pruning. Changing storage
  // representation alone keeps the revision and the original edit time intact.
  await transaction(pool, async db => {
    const updated = await db.query(
      `UPDATE design_records SET draft=$4
     WHERE id=$1 AND revision=$2 AND draft=$3 AND status IN ('draft','saved')`,
      [id, revision, record.draft, prepared.data],
    );
    if (!updated.rowCount) throw new Error('Design changed');
    await prepared.commit(db, revision);
    await db.query('INSERT INTO design_asset_backfills(design_id,revision,original_draft,migrated_draft) VALUES ($1,$2,$3,$4)', [
      id,
      revision,
      record.draft,
      prepared.data,
    ]);
  });
}

async function cleanup(pool: pg.Pool, storage: AssetStorage, id: string, revision: number) {
  const {
    rows: [backup],
  } = await pool.query<{ original_draft: Draft; migrated_draft: Draft }>(
    'SELECT original_draft,migrated_draft FROM design_asset_backfills WHERE design_id=$1 AND revision=$2',
    [id, revision],
  );
  if (!backup) return;
  const restored = await hydrateAssets(pool, storage, id, backup.migrated_draft);
  if (!hasAssetRefs(backup.migrated_draft) || !isDeepStrictEqual(backup.original_draft, restored))
    throw new Error('Asset round trip failed');
  await pool.query('DELETE FROM design_asset_backfills WHERE design_id=$1 AND revision=$2 AND original_draft=$3 AND migrated_draft=$4', [
    id,
    revision,
    backup.original_draft,
    backup.migrated_draft,
  ]);
}

async function prune(pool: pg.Pool, storage: Storage, id: string) {
  // The FK blocks concurrent references from committing after retirement. If
  // deletion fails, the next run retries the key even though its asset is gone.
  await pool.query(
    `WITH retired AS (
    DELETE FROM design_assets a WHERE a.id=$1 AND ${orphan} RETURNING id,object_key
  ) INSERT INTO design_asset_deletions(asset_id,object_key) SELECT id,object_key FROM retired`,
    [id],
  );
  const {
    rows: [retired],
  } = await pool.query<{ object_key: string }>('SELECT object_key FROM design_asset_deletions WHERE asset_id=$1', [id]);
  if (!retired) return;
  await storage.delete(retired.object_key);
  await pool.query('DELETE FROM design_asset_deletions WHERE asset_id=$1', [id]);
}

export async function backfillDesignAssets(pool: pg.Pool, storage: Storage, mode: Mode) {
  const source = sources[mode];
  const result = { candidates: 0, completed: 0, failed: [] as string[] };
  let cursor: string | null = null;
  let version = 0;
  for (;;) {
    const { rows }: pg.QueryResult<{ id: string; revision: number }> = await pool.query(
      `SELECT id,revision FROM (${source}) s
       WHERE $1::uuid IS NULL OR (id,revision)>($1,$2)
       ORDER BY id,revision LIMIT 100`,
      [cursor, version],
    );
    if (!rows.length) return result;
    for (const { id, revision } of rows) {
      cursor = id;
      // A user can save new revisions while the scan is running. Visit each design once.
      version = mode === 'cleanup' ? revision : 2147483647;
      result.candidates++;
      if (mode === 'preview') continue;
      try {
        if (mode === 'apply') await migrate(pool, storage, id, revision);
        else if (mode === 'cleanup') await cleanup(pool, storage, id, revision);
        else await prune(pool, storage, id);
        result.completed++;
      } catch {
        result.failed.push(id);
      }
    }
  }
}
