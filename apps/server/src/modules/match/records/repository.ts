import type pg from 'pg';
import { createHash } from 'node:crypto';
import type { createStorage } from '../../../infra/storage.js';
import {
  rulesVersion,
  type BoothSpace,
  type Candidate,
  type CandidateImage,
  type Catalog,
  type MatchDiagnostics,
  type MatchItem,
  type Option,
  type PublicImage,
} from '../domain.js';
import { localizedLabel, type DictionaryAlias } from '../../dictionaries/language.js';
import { checkSchemeContent } from '../../schemes/readiness.js';
import { signImageLinks } from '../../media/links.js';
import type { Renditions } from '../../media/renditions.js';

interface CandidateRow {
  id: string;
  code: string;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  areaM2: number;
  openingCount: number;
  productSystemId: string;
  styleId: string | null;
  industryIds: string[] | null;
  budgetTierId: string | null;
  zoneIds: string[] | null;
  featureIds: string[] | null;
  keywords: string[] | null;
  description: string | null;
  verificationStatus: string;
  bomVerified: boolean;
  invalidTags: boolean;
  changedAssets: boolean;
}

interface AssetRow {
  id: string;
  schemeId: string;
  type: string;
  order: number;
  relatedAssetId: string | null;
  objectKey: string;
  renditions: Renditions | null;
  width: number | null;
  height: number | null;
  byteSize: string | null;
  mime: string;
}

export async function loadCatalog(
  pool: pg.Pool | pg.PoolClient,
  locale = 'zh-CN',
): Promise<Catalog & { rulesVersion: string; dictionaryVersion: string }> {
  const result = await pool.query<{
    type: string;
    id: string;
    value: string;
    label: string;
    labels: Record<string, string>;
    aliases: DictionaryAlias[];
  }>(`SELECT d.code AS type, i.id::text AS id, i.item_value AS value, i.item_label AS label, i.labels, i.aliases
    FROM dictionaries d JOIN dictionary_items i ON i.dictionary_id = d.id
    WHERE d.enabled AND i.enabled AND d.code IN ('opening_count','product_system','style','industry','budget_tier','functional_zone','key_feature')
    ORDER BY d.code, i.sort_order, i.id`);
  const byType = (type: string, useValue = false): Option[] =>
    result.rows
      .filter(row => row.type === type)
      .map(row => ({
        id: useValue ? row.value : row.id,
        value: row.value,
        label: localizedLabel(row, locale),
        labels: { 'zh-CN': row.label, ...row.labels },
        aliases: row.aliases ?? [],
      }));
  const spaces = await pool.query<{ id: string; lengthMm: number; widthMm: number; heightMm: number }>(`
    SELECT i.id::text AS id, i.length_mm AS "lengthMm", i.width_mm AS "widthMm", i.height_mm AS "heightMm"
    FROM dictionary_items i JOIN dictionaries d ON d.id = i.dictionary_id
    WHERE d.code = 'booth_size' AND d.enabled AND i.enabled AND i.length_mm > 0 AND i.width_mm > 0 AND i.height_mm > 0
      AND EXISTS (SELECT 1 FROM schemes s WHERE s.length_mm = i.length_mm AND s.width_mm = i.width_mm
        AND s.height_mm = i.height_mm AND s.publish_status = 'published'
        AND (SELECT r.decision FROM scheme_reviews r WHERE r.scheme_id = s.id AND r.scheme_revision = s.revision
          AND r.phase = 'overall' ORDER BY r.created_at DESC, r.id DESC LIMIT 1) = 'pass')
    ORDER BY i.sort_order, i.length_mm, i.width_mm, i.height_mm, i.id`);
  const boothSpaces: BoothSpace[] = spaces.rows.map(row => ({
    id: row.id,
    label: `${row.lengthMm / 1000} × ${row.widthMm / 1000} × ${row.heightMm / 1000} m`,
    lengthMm: row.lengthMm,
    widthMm: row.widthMm,
    heightMm: row.heightMm,
  }));

  return {
    boothSpaces,
    openingCounts: byType('opening_count', true),
    productSystems: byType('product_system'),
    styles: byType('style'),
    industries: byType('industry'),
    budgetTiers: byType('budget_tier'),
    zones: byType('functional_zone'),
    features: byType('key_feature'),
    rulesVersion,
    dictionaryVersion: createHash('sha256')
      .update(JSON.stringify([result.rows, spaces.rows]))
      .digest('hex')
      .slice(0, 16),
  };
}

export interface BlockedCandidate {
  candidate: Pick<Candidate, 'specifications' | 'zoneIds' | 'featureIds'>;
  reasons: ('invalidTags' | 'incompleteAssets' | 'unverifiedChecklist' | 'invalidData')[];
}

export async function loadCandidatePool(
  pool: pg.Pool | pg.PoolClient,
  catalog: Catalog,
  code?: string,
): Promise<{
  candidates: Candidate[];
  diagnostics: MatchDiagnostics;
  blocked: BlockedCandidate[];
  invalidTags: number;
  changedAssets: number;
}> {
  const result = await pool.query<CandidateRow>(
    `
    SELECT s.id, s.code, s.length_mm AS "lengthMm", s.width_mm AS "widthMm",
      s.height_mm AS "heightMm", s.area_sqm::float8 AS "areaM2", s.opening_count AS "openingCount",
      s.product_system_id::text AS "productSystemId", s.style_id::text AS "styleId",
      s.industry_ids::text[] AS "industryIds", s.budget_tier_id::text AS "budgetTierId", s.zone_ids::text[] AS "zoneIds",
      s.feature_ids::text[] AS "featureIds", s.verification_status AS "verificationStatus", s.keywords, s.description,
      EXISTS (SELECT 1 FROM scheme_boms b WHERE b.scheme_id = s.id AND b.status = 'verified') AS "bomVerified",
      EXISTS (SELECT 1 FROM scheme_baseline_assets a WHERE a.scheme_id = s.id AND a.is_active AND a.updated_at >
        (SELECT max(r.created_at) FROM scheme_reviews r WHERE r.scheme_id = s.id AND r.scheme_revision = s.revision AND r.phase = 'overall')) AS "changedAssets",
      EXISTS (SELECT 1 FROM unnest(array_remove(ARRAY[s.product_system_id, s.style_id, s.budget_tier_id] || s.industry_ids || s.zone_ids || s.feature_ids, NULL)) AS selected(id)
         LEFT JOIN dictionary_items di ON di.id = selected.id AND di.enabled
         LEFT JOIN dictionaries d ON d.id = di.dictionary_id AND d.enabled WHERE d.id IS NULL) AS "invalidTags"
    FROM schemes s
    WHERE s.publish_status = 'published'
      AND (SELECT r.decision FROM scheme_reviews r WHERE r.scheme_id = s.id AND r.scheme_revision = s.revision
        AND r.phase = 'overall' ORDER BY r.created_at DESC, r.id DESC LIMIT 1) = 'pass'
      ${code === undefined ? '' : 'AND s.code = $1'}
    ORDER BY s.code`,
    code === undefined ? [] : [code],
  );

  const blocked: BlockedCandidate[] = [];
  const invalidTags = result.rows.filter(row => row.invalidTags).length;
  const changedAssets = result.rows.filter(row => row.changedAssets).length;
  const diagnostics: MatchDiagnostics = {
    reviewedPublished: result.rows.filter(row => !row.invalidTags && !row.changedAssets).length,
    ready: 0,
    exclusions: { unverifiedChecklist: 0, incompleteAssets: 0, invalidData: 0, productSystem: 0, height: 0, tags: 0, dimensions: 0 },
  };
  if (!result.rows.length) return { candidates: [], diagnostics, blocked, invalidTags, changedAssets };

  const assets = await pool.query<AssetRow>(
    `
    SELECT a.id, a.scheme_id AS "schemeId", a.type, a.sort_order AS "order", a.related_asset_id AS "relatedAssetId",
      v.object_key AS "objectKey", v.original_filename AS "originalFilename", v.renditions, v.width_px AS width, v.height_px AS height, v.mime_type AS mime, v.byte_size::text AS "byteSize"
    FROM scheme_baseline_assets a
    LEFT JOIN LATERAL (SELECT * FROM asset_versions WHERE asset_id = a.id ORDER BY created_at DESC, id DESC LIMIT 1) v ON true
    WHERE a.scheme_id = ANY($1::uuid[]) AND a.is_active = true
    ORDER BY a.scheme_id, a.sort_order, a.id`,
    [result.rows.map(row => row.id)],
  );

  const assetsByScheme = new Map<string, AssetRow[]>();
  for (const asset of assets.rows) {
    const bound = assetsByScheme.get(asset.schemeId);
    if (bound) bound.push(asset);
    else assetsByScheme.set(asset.schemeId, [asset]);
  }
  const productSystems = new Map(catalog.productSystems.map(option => [option.id, option]));
  const candidates: Candidate[] = [];

  for (const row of result.rows) {
    const product = productSystems.get(row.productSystemId);
    const bound = assetsByScheme.get(row.id) ?? [];
    const images = bound.filter(asset => asset.type === 'rendering');
    const { blockers, assetIncomplete: incompleteAssets } = checkSchemeContent(
      { ...row, areaM2: row.areaM2 == null ? null : String(row.areaM2) },
      bound.map(asset => ({
        ...asset,
        sortOrder: asset.order,
        widthPx: asset.width,
        heightPx: asset.height,
        mimeType: asset.mime,
      })),
    );
    const invalidData =
      !product || blockers.some(code => ['VERIFICATION_FAILED', 'DIMENSION_INCOMPLETE', 'OPENING_COUNT_INVALID'].includes(code));
    const specifications = {
      lengthMm: row.lengthMm,
      widthMm: row.widthMm,
      heightMm: row.heightMm,
      areaM2: row.areaM2,
      openingCount: row.openingCount,
      productSystemId: row.productSystemId,
      productSystemLabel: product?.label ?? '',
    };
    const reasons: BlockedCandidate['reasons'] = [];
    if (row.invalidTags) reasons.push('invalidTags');
    if (row.changedAssets || incompleteAssets) reasons.push('incompleteAssets');
    if (!row.bomVerified) reasons.push('unverifiedChecklist');
    if (invalidData && (!row.invalidTags || product)) reasons.push('invalidData');
    // 保留公开诊断原来的统计范围。额外的排除原因只进入后台快照。
    if (!row.invalidTags && !row.changedAssets) {
      if (!row.bomVerified) diagnostics.exclusions.unverifiedChecklist++;
      if (incompleteAssets) diagnostics.exclusions.incompleteAssets++;
      if (invalidData) diagnostics.exclusions.invalidData++;
    }
    if (reasons.length) {
      blocked.push({ candidate: { specifications, zoneIds: row.zoneIds ?? [], featureIds: row.featureIds ?? [] }, reasons });
      continue;
    }
    diagnostics.ready++;
    candidates.push({
      code: row.code,
      specifications,
      images: images.map(image => ({
        assetId: image.id,
        objectKey: image.objectKey,
        renditions: image.renditions,
        order: image.order,
        width: image.width!,
        height: image.height!,
      })),
      styleId: row.styleId,
      industryIds: row.industryIds ?? [],
      budgetTierId: row.budgetTierId,
      zoneIds: row.zoneIds ?? [],
      featureIds: row.featureIds ?? [],
      keywords: row.keywords ?? [],
      description: row.description ?? '',
    });
  }
  return { candidates, diagnostics, blocked, invalidTags, changedAssets };
}

type Signer = Pick<ReturnType<typeof createStorage>, 'signDownload'>;

export function signImages(storage: Signer, images: CandidateImage[]): Promise<PublicImage[]> {
  return Promise.all(
    images.map(async ({ objectKey, renditions, ...image }) => {
      const [links, originalUrl] = await Promise.all([
        signImageLinks(storage, { objectKey, renditions }, 300),
        storage.signDownload(objectKey, 300),
      ]);
      return { ...image, ...links, originalUrl };
    }),
  );
}

export function signMatchItems(storage: Signer, items: MatchItem[]): Promise<MatchItem<PublicImage>[]> {
  return Promise.all(items.map(async item => ({ ...item, images: await signImages(storage, item.images) })));
}
