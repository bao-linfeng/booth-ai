import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { createStorage } from '../../../infra/storage.js';

type Storage = Pick<ReturnType<typeof createStorage>, 'putBuffer' | 'deleteObject' | 'signDownload'>;

export type DesignRendererAssetCategory = 'scene' | 'parts-library' | 'stl';

export interface DesignRendererAsset {
  key: string;
  category: DesignRendererAssetCategory;
  filename: string;
  byteSize: number;
  updatedAt: string;
}

type Row = Omit<DesignRendererAsset, 'updatedAt'> & { updatedAt: Date; objectKey: string };
const columns = `asset_key AS key, category, object_key AS "objectKey", filename AS "filename",
  byte_size AS "byteSize", updated_at AS "updatedAt"`;

function toAsset(row: Row): DesignRendererAsset {
  return {
    key: row.key,
    category: row.category,
    filename: row.filename,
    byteSize: Number(row.byteSize),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function assetObjectKey(key: string): string {
  return `fs62-renderer-assets/${encodeURIComponent(key)}`;
}

export async function listDesignRendererAssets(pool: pg.Pool): Promise<DesignRendererAsset[]> {
  const result = await pool.query<Row>(`SELECT ${columns} FROM design_renderer_assets ORDER BY category, asset_key`);
  return result.rows.map(toAsset);
}

export async function listDesignRendererAssetUrls(pool: pg.Pool, storage: Storage, keys: string[]): Promise<Record<string, string>> {
  if (!keys.length) return {};
  const result = await pool.query<{ key: string; objectKey: string }>(
    'SELECT asset_key AS key, object_key AS "objectKey" FROM design_renderer_assets WHERE asset_key = ANY($1::text[])',
    [keys],
  );
  return Object.fromEntries(
    await Promise.all(result.rows.map(async row => [row.key, await storage.signDownload(row.objectKey, 900)] as const)),
  );
}

export async function listDesignRendererAssetObjectKeys(pool: pg.Pool): Promise<Record<string, string>> {
  const result = await pool.query<{ key: string; objectKey: string }>(
    'SELECT asset_key AS key, object_key AS "objectKey" FROM design_renderer_assets',
  );
  return Object.fromEntries(result.rows.map(row => [row.key, row.objectKey]));
}

export async function replaceDesignRendererAsset(
  pool: pg.Pool,
  storage: Storage,
  input: { key: string; category: DesignRendererAssetCategory; filename: string; buffer: Buffer; adminId: string },
): Promise<DesignRendererAsset> {
  const objectKey = `${assetObjectKey(input.key)}/${randomUUID()}`;
  let client: pg.PoolClient | undefined;
  try {
    await storage.putBuffer(objectKey, input.buffer, input.category === 'stl' ? 'model/stl' : 'application/x-blender');
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`fs62-renderer-assets:${input.key}`]);
    const previous = await client.query<{ objectKey: string }>(
      'SELECT object_key AS "objectKey" FROM design_renderer_assets WHERE asset_key = $1 FOR UPDATE',
      [input.key],
    );
    const result = await client.query<Row>(
      `INSERT INTO design_renderer_assets(asset_key, category, object_key, filename, byte_size, updated_by)
       VALUES($1, $2, $3, $4, $5, $6)
       ON CONFLICT(asset_key) DO UPDATE SET category = EXCLUDED.category, object_key = EXCLUDED.object_key,
         filename = EXCLUDED.filename, byte_size = EXCLUDED.byte_size,
         updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING ${columns}`,
      [input.key, input.category, objectKey, input.filename, input.buffer.length, input.adminId],
    );
    await client.query('COMMIT');
    if (previous.rows[0] && previous.rows[0].objectKey !== objectKey)
      await storage.deleteObject(previous.rows[0].objectKey).catch(() => {});
    return toAsset(result.rows[0]!);
  } catch (error) {
    await client?.query('ROLLBACK').catch(() => {});
    await storage.deleteObject(objectKey).catch(() => {});
    throw error;
  } finally {
    client?.release();
  }
}

export async function deleteDesignRendererAsset(pool: pg.Pool, storage: Storage, key: string): Promise<void> {
  const result = await pool.query<{ objectKey: string }>(
    'DELETE FROM design_renderer_assets WHERE asset_key = $1 RETURNING object_key AS "objectKey"',
    [key],
  );
  if (!result.rowCount)
    throw Object.assign(new Error('Design renderer asset not found'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  await storage.deleteObject(result.rows[0]!.objectKey).catch(() => {});
}
