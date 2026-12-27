import type pg from 'pg';
import { evaluateReadiness, type SchemeReadiness, type SchemeReadinessData, type SchemeRow } from './readiness.js';

export const maintenanceStatuses = [
  'info',
  'resources',
  'import',
  'verify',
  'exception',
  'rejected',
  'review',
  'ready',
  'published',
  'unpublished',
  'abnormal',
] as const;
export const quickFilters = ['all', 'draft', 'resources', 'verify', 'rejected', 'review', 'ready', 'published'] as const;
type AssetType = keyof SchemeReadiness['assets'];
export interface SummaryFilters {
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
  minAreaM2?: number;
  maxAreaM2?: number;
  createdFrom?: string;
  createdTo?: string;
  updatedFrom?: string;
  updatedTo?: string;
  missingAsset?: AssetType;
  bomStatus?: string;
  canPublish?: boolean;
  maintenanceStatus?: string;
  quickFilter?: string;
}
export interface SummaryAccess {
  readiness: boolean;
  reviewNotes: boolean;
  bom: boolean;
  assets: AssetType[];
  signCover?: (key: string) => Promise<string>;
}

export function maintenanceStatus(
  r: SchemeReadiness,
  bomStatus: string,
  rejected: boolean,
  invalidChecklist: boolean,
  invalidResource: boolean,
): (typeof maintenanceStatuses)[number] {
  if (r.publishStatus === 'published') return r.canSelect ? 'published' : 'abnormal';
  if (r.publishStatus === 'unpublished') return 'unpublished';
  const issues = r.coreBlockers;
  if (issues.some(code => ['DIMENSION_INCOMPLETE', 'OPENING_COUNT_INVALID', 'PRODUCT_SYSTEM_UNMAPPED', 'INVALID_TAGS'].includes(code)))
    return 'info';
  if (
    invalidResource ||
    issues.some(code =>
      [
        'RENDERING_COUNT',
        'MASK_COUNT',
        'MISSING_MODEL',
        'MISSING_DRAWING',
        'RENDER_REVIEW_REQUIRED',
        'MISSING_ARTWORK',
        'RENDERING_MASK_MISMATCH',
      ].includes(code),
    )
  )
    return 'resources';
  if (invalidChecklist || issues.includes('MISSING_CHECKLIST') || bomStatus === 'missing') return 'import';
  if (!r.assets.checklist.verified) return 'verify';
  if (issues.length) return 'exception';
  if (rejected) return 'rejected';
  return r.canPublish ? 'ready' : 'review';
}

interface Candidate extends SchemeRow {
  assets: SchemeReadinessData['assets'];
  renderReviewPending: boolean;
  renderReviewedAt: Date | null;
  bomStatus: string;
  productSystemExists: boolean;
  hasInvalidTags: boolean;
  lastOverallReview: SchemeReadinessData['lastOverallReview'];
}

// 维护进度筛选和快捷统计必须先于分页。仅查询判定所需的字段，完整记录、历史和封面仅加载当页。
export async function selectSchemePage(
  pool: pg.Pool,
  sql: string,
  values: (string | string[])[],
  options: SummaryFilters & { page: number; pageSize: number },
  access: SummaryAccess,
) {
  const result = await pool.query<Candidate>(
    `
 SELECT coalesce(rr.pending,false) AS "renderReviewPending",rr.reviewed_at AS "renderReviewedAt",s.id,s.code,s.revision,s.publish_status AS "publishStatus",s.verification_status AS "verificationStatus",
 s.length_mm AS "lengthMm",s.width_mm AS "widthMm",s.height_mm AS "heightMm",s.area_sqm::text AS "areaM2",
 s.opening_count AS "openingCount",s.product_system_id AS "productSystemId",
 EXISTS(SELECT FROM dictionary_items i JOIN dictionaries d ON d.id=i.dictionary_id
 WHERE i.id=s.product_system_id AND d.code='product_system' AND i.enabled AND d.enabled) AS "productSystemExists",
 EXISTS(SELECT FROM unnest(array_remove(ARRAY[s.product_system_id,s.style_id,s.budget_tier_id]||s.industry_ids||s.zone_ids||s.feature_ids,NULL)) tag(id)
 LEFT JOIN dictionary_items i ON i.id=tag.id AND i.enabled LEFT JOIN dictionaries d ON d.id=i.dictionary_id AND d.enabled WHERE d.id IS NULL) AS "hasInvalidTags",
 coalesce((SELECT status FROM scheme_boms WHERE scheme_id=s.id),'missing') AS "bomStatus",
 (SELECT json_build_object('decision',decision,'createdAt',created_at) FROM scheme_reviews
 WHERE scheme_id=s.id AND scheme_revision=s.revision AND phase='overall' ORDER BY created_at DESC,id DESC LIMIT 1) AS "lastOverallReview",
 coalesce((SELECT json_agg(json_build_object('id',a.id,'type',a.type,'sortOrder',a.sort_order,'relatedAssetId',a.related_asset_id,
 'updatedAt',a.updated_at,'widthPx',v.width_px,'heightPx',v.height_px,'mimeType',v.mime_type,'byteSize',v.byte_size::text,'objectKey',v.object_key,'originalFilename',v.original_filename))
 FROM scheme_baseline_assets a LEFT JOIN LATERAL (
 SELECT width_px,height_px,mime_type,byte_size,object_key,original_filename FROM asset_versions WHERE asset_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1
 ) v ON true WHERE a.scheme_id=s.id AND a.is_active),'[]') AS assets
 FROM schemes s LEFT JOIN scheme_render_review_status rr ON rr.scheme_id=s.id ${sql}`,
    values,
  );
  const counts: Record<string, number> = {
    all: 0,
    draft: 0,
    published: 0,
    ...(access.readiness ? { resources: 0, verify: 0, rejected: 0, review: 0, ready: 0 } : {}),
  };
  const offset = (options.page - 1) * options.pageSize;
  let total = 0;
  const data = [];
  for (const row of result.rows) {
    const { assets, bomStatus, lastOverallReview, productSystemExists, hasInvalidTags } = row;
    const ready = evaluateReadiness({
      scheme: row,
      assets,
      renderReviewPending: row.renderReviewPending,
      renderReviewedAt: row.renderReviewedAt,
      bomVerified: bomStatus === 'verified',
      lastOverallReview,
      productSystemExists,
      hasInvalidTags,
    });
    const invalid = assets.filter(a => !a.objectKey || !a.byteSize || Number(a.byteSize) <= 0);
    const status = maintenanceStatus(
      ready,
      bomStatus,
      lastOverallReview?.decision === 'reject',
      invalid.some(a => a.type === 'checklist'),
      invalid.some(a => a.type !== 'checklist'),
    );
    const missing = options.missingAsset;
    if (missing === 'model') {
      if (!ready.blockers.includes('MISSING_MODEL')) continue;
    } else if (missing && ready.assets[missing].count >= (missing === 'rendering' || missing === 'mask' ? 3 : 1)) continue;
    if (options.bomStatus && options.bomStatus !== bomStatus) continue;
    if (options.maintenanceStatus && options.maintenanceStatus !== status) continue;
    if (options.canPublish !== undefined && options.canPublish !== ready.canPublish) continue;
    const quick = ['all'];
    if (row.publishStatus === 'draft' || row.publishStatus === 'published') quick.push(row.publishStatus);
    if (access.readiness && ['resources', 'verify', 'rejected', 'review', 'ready'].includes(status)) quick.push(status);
    for (const key of quick) counts[key] = (counts[key] ?? 0) + 1;
    if (options.quickFilter && !quick.includes(options.quickFilter)) continue;
    total++;
    if (total <= offset || total > offset + options.pageSize) continue;
    data.push({
      id: row.id,
      assetCounts: access.assets.length ? Object.fromEntries(access.assets.map(type => [type, ready.assets[type].count])) : null,
      bomStatus: access.bom ? bomStatus : null,
      maintenanceStatus: access.readiness ? status : null,
      canPublish: access.readiness ? ready.canPublish : null,
      canSelect: access.readiness ? ready.canSelect : null,
      blockers: access.readiness ? ready.blockers : null,
      blockerCount: access.readiness ? ready.blockers.length : null,
    });
  }
  return { counts, total, data };
}

interface History {
  id: string;
  latestReview: { schemeRevision: number; phase: string; decision: string; notes: string | null; createdAt: string } | null;
  lastUnpublishReason: string | null;
  coverKey: string | null;
}
export async function loadPageHistory(pool: pg.Pool, ids: string[], access: SummaryAccess) {
  const rows = await pool.query<History>(
    `SELECT s.id,
 (SELECT coalesce(detail->>'reason','') FROM admin_audit_logs WHERE target_type='scheme' AND target_id=s.code AND action='scheme.unpublish' AND created_at>=s.created_at ORDER BY created_at DESC,id DESC LIMIT 1) AS "lastUnpublishReason",
 CASE WHEN $2 THEN (SELECT json_build_object('schemeRevision',scheme_revision,'phase',phase,'decision',decision,'createdAt',created_at,'notes',CASE WHEN $3 THEN notes END) FROM scheme_reviews
 WHERE scheme_id=s.id ORDER BY created_at DESC,id DESC LIMIT 1) END AS "latestReview",
 CASE WHEN $4 THEN (SELECT coalesce(v.renditions->'preview'->>'key',v.object_key) FROM scheme_baseline_assets a JOIN LATERAL
 (SELECT renditions,object_key,mime_type,byte_size FROM asset_versions WHERE asset_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1) v ON true
 WHERE a.scheme_id=s.id AND a.is_active AND a.type='rendering' AND v.mime_type IN ('image/png','image/jpeg','image/webp') AND v.byte_size>0 AND v.object_key<>'' ORDER BY a.sort_order,a.id LIMIT 1) END AS "coverKey"
 FROM schemes s WHERE s.id=ANY($1::uuid[])`,
    [ids, access.readiness, access.reviewNotes, !!access.signCover],
  );
  return new Map(
    await Promise.all(
      rows.rows.map(async ({ id, coverKey, ...history }) => {
        let coverUrl = null;
        let coverFailed = false;
        if (coverKey && access.signCover) {
          try {
            coverUrl = await access.signCover(coverKey);
          } catch {
            coverFailed = true;
          }
        }
        return [id, { ...history, coverUrl, coverFailed }] as const;
      }),
    ),
  );
}
