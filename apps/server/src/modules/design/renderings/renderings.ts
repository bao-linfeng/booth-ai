import { transaction } from '../../../infra/database.js';
import { artifactOwner, lockDraftRevision, type DraftAccess } from '../records/browser.js';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { createStorage } from '../../../infra/storage.js';

type RenderingStorage = Pick<ReturnType<typeof createStorage>, 'putBuffer' | 'deleteObject' | 'signDownload'>;
type RenderView = 'front' | 'left' | 'right';
type RenderImages = Record<RenderView, Buffer>;

const views: RenderView[] = ['front', 'left', 'right'];
const notFound = () => Object.assign(new Error('Design not found'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });

export async function saveDesignRendering(
  pool: pg.Pool,
  storage: RenderingStorage,
  userId: string,
  designId: string,
  images: RenderImages,
  access?: DraftAccess,
) {
  async function check(client: pg.PoolClient) {
    if (access) return lockDraftRevision(client, designId, userId, access);
    const design = await client.query(
      "SELECT id FROM design_records WHERE id=$1 AND user_id=$2 AND status='saved' AND NOT archived FOR UPDATE",
      [designId, userId],
    );
    if (!design.rowCount) throw notFound();
  }
  await transaction(pool, check);

  const keys: Partial<Record<RenderView, string>> = {};
  const objectId = randomUUID();
  for (const view of views) {
    const key = `booth-designs/${userId}/fs62-renderings/${designId}/${objectId}/${view}.png`;
    keys[view] = key;
  }
  let client: pg.PoolClient | undefined;
  let committed = false;
  try {
    const uploads = await Promise.allSettled(views.map(view => storage.putBuffer(keys[view]!, images[view], 'image/png')));
    const failedUpload = uploads.find(result => result.status === 'rejected');
    if (failedUpload?.status === 'rejected') throw failedUpload.reason;
    client = await pool.connect();
    await client.query('BEGIN');
    await check(client);
    const latest = await client.query<{ revision: number }>(
      'SELECT revision FROM design_render_versions WHERE design_id = $1 ORDER BY revision DESC LIMIT 1',
      [designId],
    );
    const revision = (latest.rows[0]?.revision ?? 0) + 1;
    const { rows } = await client.query<{ id: string; revision: number; createdAt: Date }>(
      `INSERT INTO design_render_versions(design_id, revision, front_key, left_key, right_key, design_revision)
       VALUES($1, $2, $3, $4, $5, (SELECT revision FROM design_records WHERE id=$1)) RETURNING id, revision, created_at AS "createdAt"`,
      [designId, revision, keys.front, keys.left, keys.right],
    );
    await client.query('COMMIT');
    committed = true;
    return rows[0]!;
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (!committed) await Promise.all(Object.values(keys).map(key => storage.deleteObject(key!).catch(() => {})));
    throw error;
  } finally {
    client?.release();
  }
}

export async function getLatestDesignRendering(
  pool: pg.Pool,
  storage: Pick<RenderingStorage, 'signDownload'>,
  userId: string,
  designId: string,
  browser?: string,
) {
  const design = await artifactOwner(pool, designId, browser);
  if (design && design.ownerId !== userId) throw notFound();
  if (!design) return null;
  const { rows } = await pool.query<{ id: string; revision: number; images: Record<RenderView, string>; createdAt: Date }>(
    `SELECT r.id, r.revision,
            jsonb_build_object('front', r.front_key, 'left', r.left_key, 'right', r.right_key) AS images,
            r.created_at AS "createdAt"
     FROM design_render_versions r JOIN design_records d ON d.id = r.design_id
     WHERE r.design_id = $1 AND d.user_id = $2 AND d.status IN ('draft','saved') AND (d.status='draft' OR r.design_revision=d.revision OR (r.design_revision IS NULL AND d.revision=1)) ORDER BY r.revision DESC LIMIT 1`,
    [designId, userId],
  );
  const rendering = rows[0];
  if (!rendering) return null;
  const images = Object.fromEntries(
    await Promise.all(views.map(async view => [view, await storage.signDownload(rendering.images[view], 900)])),
  ) as Record<RenderView, string>;
  return { ...rendering, images };
}
