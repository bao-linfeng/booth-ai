import type pg from 'pg';
import { writeAuditLog } from '../../infra/audit.js';
import { transaction } from '../../infra/database.js';

type AssetType = 'mask' | 'drawing';
interface ReviewTarget {
  assetId: string;
  assetRevision: number;
  type: AssetType;
  versionId: string;
  renderingVersionId: string | null;
}
interface ReviewItem extends ReviewTarget {
  generated: boolean;
  coverage: number | null;
  decision: 'pass' | 'reject' | null;
  notes: string | null;
  adminId: string | null;
  adminName: string | null;
  createdAt: Date | null;
}

interface ReviewInput extends ReviewTarget {
  decision: 'pass' | 'reject';
  notes?: string | null;
}

export async function listRenderReviews(pool: pg.Pool, code: string, types: AssetType[], includeDetails: boolean) {
  const batch = await pool.query<{ scheme_id: string }>(
    'SELECT b.scheme_id FROM schemes s JOIN scheme_render_batches b ON b.scheme_id=s.id WHERE s.code=$1 AND NOT s.archived',
    [code],
  );
  const schemeId = batch.rows[0]?.scheme_id;
  if (!schemeId) return { enabled: false, items: [], history: [] };
  const { rows: items } = await pool.query<ReviewItem>(
    `SELECT v.asset_id AS "assetId",v.asset_revision AS "assetRevision",v.type,v.version_id AS "versionId",
       v.rendering_version_id AS "renderingVersionId",v.generated,v.coverage,v.decision,v.created_at AS "createdAt",
       CASE WHEN $3 THEN v.notes END AS notes,CASE WHEN $3 THEN v.admin_id END AS "adminId",
       CASE WHEN $3 THEN coalesce(nullif(u.nickname,''),u.username) END AS "adminName"
     FROM scheme_current_render_reviews v LEFT JOIN admins u ON u.id=v.admin_id
     WHERE v.scheme_id=$1 AND v.type=ANY($2::text[]) ORDER BY v.type,v.asset_id`,
    [schemeId, types, includeDetails],
  );
  const history = includeDetails
    ? (
        await pool.query<ReviewItem>(
          `SELECT r.asset_id AS "assetId",r.asset_revision AS "assetRevision",a.type,r.version_id AS "versionId",
       r.rendering_version_id AS "renderingVersionId",b.generated_versions ? r.version_id::text AS generated,
       (b.manifest->'files'->(b.generated_versions->>r.version_id::text)->>'coverage')::float8 AS coverage,
       r.decision,r.notes,r.admin_id AS "adminId",coalesce(nullif(u.nickname,''),u.username) AS "adminName",r.created_at AS "createdAt"
     FROM scheme_render_reviews r JOIN scheme_render_batches b ON b.scheme_id=r.scheme_id
     JOIN scheme_baseline_assets a ON a.id=r.asset_id JOIN admins u ON u.id=r.admin_id
     WHERE r.scheme_id=$1 AND a.type=ANY($2::text[]) ORDER BY r.id DESC`,
          [schemeId, types],
        )
      ).rows
    : [];
  return { enabled: true, items, history };
}

function stale(): never {
  throw Object.assign(new Error('Render review target changed'), { statusCode: 409, reason: 'SCHEME_RENDER_REVIEW_STALE' });
}

export async function reviewRenderAsset(pool: pg.Pool, code: string, adminId: string, input: ReviewInput) {
  return transaction(pool, async client => {
    const { assetId, assetRevision, versionId, renderingVersionId, type, decision } = input;
    const notes = input.notes?.trim() || null;
    // 与上传、改配对及发布共用方案锁，获得锁后重新读取当前版本。
    const schemeId = (
      await client.query<{ id: string }>(
        "SELECT id FROM schemes WHERE code=$1 AND NOT archived AND publish_status<>'published' FOR UPDATE",
        [code],
      )
    ).rows[0]?.id;
    if (!schemeId) stale();
    const target = (
      await client.query<{
        paired: boolean | null;
        generated: boolean;
        coverage: number | null;
        decision: string | null;
        notes: string | null;
        admin_id: string | null;
      }>(
        `SELECT paired,generated,coverage,decision,notes,admin_id FROM scheme_current_render_reviews
       WHERE scheme_id=$1 AND type=$2 AND asset_id=$3 AND asset_revision=$4 AND version_id=$5
         AND rendering_version_id IS NOT DISTINCT FROM $6::uuid`,
        [schemeId, type, assetId, assetRevision, versionId, renderingVersionId],
      )
    ).rows[0];
    if (!target) stale();
    const invalidMask =
      type === 'mask' && (!target.paired || (target.generated && !(target.coverage && target.coverage > 0 && target.coverage <= 1)));
    if ((decision === 'pass' && invalidMask) || (decision === 'reject' && !notes))
      throw Object.assign(new Error('Invalid render review'), { statusCode: 400, reason: 'SCHEME_RENDER_REVIEW_INVALID' });
    if (target.decision === decision && target.notes === notes && target.admin_id === adminId) return { ok: true };
    await client.query(
      `INSERT INTO scheme_render_reviews (scheme_id,asset_id,asset_revision,version_id,rendering_version_id,decision,notes,admin_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [schemeId, assetId, assetRevision, versionId, renderingVersionId, decision, notes, adminId],
    );
    await writeAuditLog(client, {
      adminId,
      action: 'scheme.render-review',
      targetType: 'scheme',
      targetId: code,
      detail: { assetId, assetRevision, type, versionId, renderingVersionId, decision },
    });
    return { ok: true };
  });
}
