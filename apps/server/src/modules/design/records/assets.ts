import { createHash, randomUUID } from 'node:crypto';
import type pg from 'pg';
import sharp from 'sharp';
import type { createStorage } from '../../../infra/storage.js';
import { fail } from './browser.js';

type Db = pg.Pool | pg.PoolClient;
type Draft = Record<string, unknown>;
type Storage = ReturnType<typeof createStorage>;
export type AssetStorage = Pick<Storage, 'getBuffer' | 'putBuffer'>;
type Asset = { id: string; object_key: string; mime_type: string; byte_size: number; checksum: string };
const prefix = 'design-asset:';
const maxBytes = 6 * 1024 * 1024;
const checksum = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const invalid = () => fail('BOOTH_PLAN_IMAGE_INVALID', 400);

function mapImages(value: unknown, transform: (image: string) => string, depth = 0): unknown {
  if (depth > 80) fail('INVALID_REQUEST', 400);
  if (typeof value === 'string' && (value.startsWith(prefix) || value.startsWith('data:image/'))) return transform(value);
  if (Array.isArray(value)) return value.map(item => mapImages(item, transform, depth + 1));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapImages(item, transform, depth + 1)]));
  return value;
}

function images(draft: Draft | null) {
  const values: string[] = [];
  mapImages(draft, value => {
    values.push(value);
    return value;
  });
  return values;
}
export function hasAssetRefs(draft: Draft | null) {
  return images(draft).some(value => value.startsWith(prefix));
}
export function hasImages(draft?: Draft) {
  return !!draft && images(draft).length > 0;
}

async function linked(db: Db, designId: string, ids?: string[]) {
  return (
    await db.query<Asset>(
      `SELECT DISTINCT a.* FROM design_asset_refs r JOIN design_assets a ON a.id=r.asset_id
    WHERE r.design_id=$1 AND ($2::uuid[] IS NULL OR a.id=ANY($2))`,
      [designId, ids],
    )
  ).rows;
}

async function read(storage: Pick<Storage, 'getBuffer'> | undefined, asset: Asset) {
  if (!storage) throw new Error('Missing design storage');
  const bytes = await storage.getBuffer(asset.object_key, asset.byte_size);
  if (bytes.length !== asset.byte_size || checksum(bytes) !== asset.checksum) throw new Error('Design asset integrity check failed');
  return 'data:' + asset.mime_type + ';base64,' + bytes.toString('base64');
}

function reference(value: string) {
  const id = value.slice(prefix.length);
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) fail('RESOURCE_NOT_FOUND', 404);
  return id;
}

export async function hydrateAssets(
  db: Db,
  storage: Pick<Storage, 'getBuffer'> | undefined,
  designId: string,
  draft: Draft | null,
): Promise<Draft | null> {
  const refs = images(draft)
    .filter(value => value.startsWith(prefix))
    .map(reference);
  if (!refs.length) return draft;
  const resolved = new Map<string, string>();
  for (const asset of await linked(db, designId, refs)) resolved.set(prefix + asset.id, await read(storage, asset));
  return mapImages(draft, value => (value.startsWith(prefix) ? (resolved.get(value) ?? fail('RESOURCE_NOT_FOUND', 404)) : value)) as Draft;
}

// Complete storage I/O before taking browser and revision locks. Only the commit
// below publishes references. Never accept a caller-supplied object key.
export async function prepareAssets(db: Db, storage: AssetStorage | undefined, designId: string, draft: Draft, expected?: string) {
  const values = images(draft);
  if (values.length > 128) invalid();
  const existing = values.length ? await linked(db, designId) : [];
  const replacements = new Map<string, Asset>();
  const pending: Asset[] = [];
  const uploads = new Map<string, Buffer>();
  let bytesUsed = 0;
  for (const value of values) {
    let asset = replacements.get(value);
    if (!asset && value.startsWith(prefix)) {
      const id = reference(value);
      asset = existing.find(row => row.id === id) ?? fail('RESOURCE_NOT_FOUND', 404);
    }
    if (!asset) {
      const match = /^data:image\/(jpeg|png|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(value);
      if (!match) return invalid();
      const bytes = Buffer.from(match[2]!, 'base64');
      const digest = checksum(bytes);
      if (!bytes.length || bytes.length > maxBytes || bytes.toString('base64') !== match[2] || (expected && digest !== expected))
        return invalid();
      const mime = 'image/' + match[1];
      asset = existing.find(row => row.checksum === digest && row.mime_type === mime);
      if (!asset) {
        if (!storage) throw new Error('Missing design storage');
        const image = sharp(bytes, { limitInputPixels: 16000000, failOn: 'warning' });
        const meta = await image.metadata().catch(() => null);
        if (meta?.format !== match[1] || (meta?.pages ?? 1) > 1) return invalid();
        await image.stats().catch(invalid);
        const id = randomUUID();
        asset = { id, object_key: 'design-assets/' + designId + '/' + id, mime_type: mime, byte_size: bytes.length, checksum: digest };
        uploads.set(id, bytes);
        pending.push(asset);
      }
    }
    bytesUsed += asset.byte_size;
    if (bytesUsed > maxBytes) return invalid();
    replacements.set(value, asset);
  }
  for (const row of pending)
    await db.query('INSERT INTO design_assets(id,object_key,mime_type,byte_size,checksum) VALUES($1,$2,$3,$4,$5)', [
      row.id,
      row.object_key,
      row.mime_type,
      row.byte_size,
      row.checksum,
    ]);
  for (const asset of pending) {
    await storage!.putBuffer(asset.object_key, uploads.get(asset.id)!, asset.mime_type);
    await read(storage, asset);
  }
  const data = mapImages(draft, value => prefix + replacements.get(value)!.id) as Draft;
  const ids = [...new Set([...replacements.values()].map(row => row.id))];
  return {
    data,
    ids,
    async commit(client: pg.PoolClient, revision: number, staged = false) {
      const reused = ids.filter(id => !pending.some(row => row.id === id));
      if (reused.length && (await linked(client, designId, reused)).length !== reused.length) fail('RESOURCE_NOT_FOUND', 404);
      if (ids.length)
        await client.query(
          `INSERT INTO design_asset_refs(design_id,revision,asset_id,staged)
      SELECT $1,$2,unnest($3::uuid[]),$4 ON CONFLICT (design_id,revision,asset_id)
      DO UPDATE SET staged=design_asset_refs.staged AND excluded.staged`,
          [designId, revision, ids, staged],
        );
    },
  };
}

export async function copyAssets(db: pg.PoolClient, source: string, target: string, revision: number, draft: Draft | null) {
  const ids = [
    ...new Set(
      images(draft)
        .filter(value => value.startsWith(prefix))
        .map(reference),
    ),
  ];
  if (!ids.length) return;
  const result = await db.query(
    `INSERT INTO design_asset_refs(design_id,revision,asset_id)
    SELECT DISTINCT $2::uuid,$3::int,asset_id FROM design_asset_refs WHERE design_id=$1 AND asset_id=ANY($4) AND NOT staged`,
    [source, target, revision, ids],
  );
  if (result.rowCount !== ids.length) fail('RESOURCE_NOT_FOUND', 404);
}

export async function assetLink(
  db: Db,
  storage: Pick<Storage, 'signDownload' | 'signDownloadWithName'>,
  designId: string,
  assetId: string,
  download: boolean,
) {
  const [asset] = await linked(db, designId, [assetId]);
  if (!asset) fail('RESOURCE_NOT_FOUND', 404);
  const url = download
    ? await storage.signDownloadWithName(asset.object_key, asset.id + '.' + asset.mime_type.slice(6), 300)
    : await storage.signDownload(asset.object_key, 300);
  return { assetId: asset.id, url, checksum: asset.checksum, mimeType: asset.mime_type, byteSize: asset.byte_size };
}
