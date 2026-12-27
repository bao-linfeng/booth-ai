import { createHash } from 'node:crypto';
import type pg from 'pg';
import sharp from 'sharp';
import type { createStorage } from '../../infra/storage.js';

export type Storage = Pick<ReturnType<typeof createStorage>, 'getBuffer' | 'putBuffer' | 'deleteObject'>;
type File = { kind: 'front' | 'left' | 'right' | 'full' | 'structure'; objectKey: string; mimeType: string };
const checksum = (data: Buffer) => createHash('sha256').update(data).digest('hex');
function checkModel(body: Buffer) {
  if (
    body.toString('ascii', 0, 4) !== 'glTF' ||
    body.readUInt32LE(4) !== 2 ||
    body.readUInt32LE(8) !== body.length ||
    body.toString('ascii', 16, 20) !== 'JSON'
  )
    throw new Error();
  const end = 20 + body.readUInt32LE(12);
  if (end > body.length || end % 4 !== 0) throw new Error();
  const model = JSON.parse(body.toString('utf8', 20, end));
  if (
    model.asset?.version !== '2.0' ||
    !model.meshes?.length ||
    !model.nodes?.length ||
    end + 8 > body.length ||
    body.readUInt32LE(end) + end + 8 !== body.length ||
    body.readUInt32LE(end + 4) !== 0x004e4942
  )
    throw new Error();
  // A public download must be self-contained and cannot resolve private or external textures.
  for (const resource of [...(model.buffers ?? []), ...(model.images ?? [])]) {
    if (resource.uri !== undefined) throw new Error();
  }
}
async function copyOne(pool: pg.Pool, storage: Storage, batch: string, file: File) {
  const model = file.kind === 'full' || file.kind === 'structure';
  const originalFilename = file.kind === 'full' ? 'model.glb' : model ? 'structure.glb' : file.kind + '.png';
  const objectKey = 'scheme-promotions/' + batch + '/' + originalFilename;
  const mimeType = model ? 'model/gltf-binary' : 'image/png';
  if (file.mimeType !== mimeType) throw new Error();
  const body = await storage.getBuffer(file.objectKey, model ? 256 * 1024 * 1024 : 32 * 1024 * 1024);
  let dimensions = {};
  if (model) checkModel(body);
  else {
    const image = sharp(body, { failOn: 'warning', limitInputPixels: 64_000_000 });
    const { width, height, format } = await image.metadata();
    if (format !== 'png' || !width || !height) throw new Error();
    await image.stats();
    dimensions = { widthPx: width, heightPx: height };
  }
  const hash = checksum(body);
  await pool.query('INSERT INTO design_promotion_files(object_key,batch_id) VALUES($1,$2)', [objectKey, batch]);
  await storage.putBuffer(objectKey, body, mimeType);
  if (hash !== checksum(await storage.getBuffer(objectKey, body.length))) throw new Error();
  return { originalFilename, objectKey, mimeType, byteSize: body.length, checksum: hash, ...dimensions };
}
export async function copyPromotionFiles(
  pool: pg.Pool,
  storage: Storage,
  batch: string,
  files: File[],
  attachments: { objectKey: string; versionId: string; checksum?: string }[],
) {
  const assets = [];
  try {
    // Private source attachments are checked but never registered as public assets.
    for (const attachment of attachments) {
      const bytes = await storage.getBuffer(attachment.objectKey, 64 * 1024 * 1024);
      if (!bytes.length || (attachment.checksum && checksum(bytes) !== attachment.checksum)) throw new Error();
      await sharp(bytes).metadata();
    }
    for (const file of files) assets.push(await copyOne(pool, storage, batch, file));
  } catch {
    throw Object.assign(new Error(), { statusCode: 502, reason: 'DESIGN_PROMOTION_ASSET_INVALID' });
  }
  return assets;
}
// Final adoption removes reservations in the scheme transaction. Claim only abandoned
// rows here so a lost COMMIT acknowledgement can never delete adopted files.
export async function cleanPromotionFiles(pool: pg.Pool, storage: Pick<Storage, 'deleteObject'>, batch?: string) {
  const { rows } = await pool.query<{ object_key: string }>(
    `UPDATE design_promotion_files SET expires_at=now()
 WHERE object_key IN (SELECT object_key FROM design_promotion_files WHERE
 CASE WHEN $1::uuid IS NULL THEN expires_at<=now() ELSE batch_id=$1 END LIMIT 100 FOR UPDATE SKIP LOCKED)
 RETURNING object_key`,
    [batch],
  );
  for (const row of rows) {
    await storage.deleteObject(row.object_key);
    await pool.query('DELETE FROM design_promotion_files WHERE object_key=$1', [row.object_key]);
  }
}
