import type pg from 'pg';
import { digest } from '../../../lib/digest.js';
import type { FixtureModel } from '../fixtures/service.js';
import type { RenderResources, RenderStorage } from './types.js';

// Reading with FOR SHARE while enqueueing serializes the new reference with
// replacement/deletion. Signed URLs are short-lived and never persisted.
export async function readRenderResources(db: pg.Pool | pg.PoolClient, stockCodes: string[], modelIds: string[], lock = false) {
  const suffix = lock ? ' FOR SHARE' : '';
  const assets = await db.query<{ key: string; objectKey: string }>(
    `SELECT asset_key AS key, object_key AS "objectKey" FROM design_renderer_assets
     WHERE category <> 'stl' OR replace(substr(asset_key,5),'×','x') = ANY($1::text[])` + suffix,
    [stockCodes],
  );
  const models = modelIds.length
    ? (
        await db.query<{ id: string; kind: FixtureModel['kind']; blendKey: string }>(
          `SELECT id, kind, blend_key AS "blendKey" FROM design_fixtures
         WHERE id = ANY($1::text[]) AND enabled AND blend_key IS NOT NULL` + suffix,
          [modelIds],
        )
      ).rows
    : [];
  const resources: RenderResources = {
    stockCodes,
    assets: Object.fromEntries(assets.rows.map(row => [row.key, row.objectKey])),
    fixtures: Object.fromEntries(models.map(row => [row.id, row.blendKey])),
  };
  return { resources, kinds: new Map(models.map(row => [row.id, row.kind])) };
}

export async function renderResourceStatus(db: pg.Pool, snapshot: RenderResources | null) {
  if (!snapshot) return { resourceVersion: null, resourcesChanged: null };
  const current = await readRenderResources(db, snapshot.stockCodes, Object.keys(snapshot.fixtures));
  const resourceVersion = digest(snapshot);
  return { resourceVersion, resourcesChanged: resourceVersion !== digest(current.resources) };
}

export async function signRenderResources(storage: RenderStorage, keys: Record<string, string>) {
  return Object.fromEntries(
    await Promise.all(Object.entries(keys).map(async ([id, key]) => [id, await storage.signDownload(key, 900)] as const)),
  );
}

// Once replaced, a versioned key is never assigned again. Successful jobs
// retain their inputs for delivery, as do pending, leased and retrying jobs.
export async function removeUnusedResource(
  db: pg.Pool | pg.PoolClient,
  storage: Pick<RenderStorage, 'deleteObject'>,
  group: 'assets' | 'fixtures',
  id: string,
  key: string,
) {
  const used = await db.query("SELECT 1 FROM design_model_jobs WHERE status <> 'failed' AND render_resources @> $1::jsonb LIMIT 1", [
    { [group]: { [id]: key } },
  ]);
  if (!used.rowCount) await storage.deleteObject(key);
}
