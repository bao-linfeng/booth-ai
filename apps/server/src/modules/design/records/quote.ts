import { createHash } from 'node:crypto';
import type pg from 'pg';
import sharp from 'sharp';
import type { createStorage } from '../../../infra/storage.js';
import { digest } from '../../../lib/digest.js';
import { hasAssetRefs, hydrateAssets } from './assets.js';
import { matchesArchivedBom, saveDesignBom } from '../bom/bom-versions.js';
import type { BomReview, DesignBom } from '../bom/types.js';
import { loadCalculator } from '../bom-rules/service.js';
import type { DesignModelType, RenderLayout } from '../models/types.js';
import { resolveDesignSystem } from '../product-systems/registry.js';
import type { LayoutSnapshot, ProductSystemContext } from '../product-systems/types.js';
import { fail } from './browser.js';

type Saved = {
  designId: string;
  revision: number;
  title: string;
  productSystemId: string;
  productSystemValue: string;
  layout: LayoutSnapshot;
  draft: Record<string, unknown> | null;
  backgroundJobId: string | null;
  conceptJobId: string | null;
  layoutJobId: string | null;
  referenceIds: string[];
};
type Archive = {
  id: string;
  revision: number;
  name: string;
  layout: LayoutSnapshot;
  bom: DesignBom;
  contentHash: string;
  review: BomReview | null;
};
type File = {
  kind: string;
  versionId: string;
  objectKey: string;
  mimeType: string;
  checksum?: string;
  inlineData?: string;
};
type Model = {
  id: string;
  modelType: DesignModelType;
  sourceHash: string;
  layout: RenderLayout;
  objectKey: string;
  previews: Record<string, string> | null;
  valid: boolean;
};

export type SavedAssets = { source: string; draft: Saved['draft'] };

// Resolve immutable objects before taking submission locks. Never require the
// original files again to replay an already completed promotion.
export async function preloadSavedAssets(
  pool: pg.Pool,
  storage: Pick<ReturnType<typeof createStorage>, 'getBuffer'>,
  designId: string,
  scope: { userId: string } | { requestKey: string; expectedRevision: number },
) {
  const client = 'userId' in scope;
  const { rows } = await pool.query<Pick<Saved, 'draft'>>(
    "SELECT draft FROM design_records WHERE id=$1 AND status='saved' AND NOT archived AND " +
      (client
        ? 'user_id=$2'
        : 'revision=$2 AND NOT EXISTS (SELECT 1 FROM design_promotions WHERE request_key=$3 AND scheme_code IS NOT NULL)'),
    client ? [designId, scope.userId] : [designId, scope.expectedRevision, scope.requestKey],
  );
  const draft = rows[0]?.draft;
  if (!draft || !hasAssetRefs(draft)) return;
  return { source: digest([designId, draft]), draft: await hydrateAssets(pool, storage, designId, draft) };
}

export function restoreSavedAssets(saved: Saved, assets?: SavedAssets) {
  if (!assets && !hasAssetRefs(saved.draft)) return;
  if (!assets || assets.source !== digest([saved.designId, saved.draft])) fail('DESIGN_RECORD_CONFLICT');
  saved.draft = assets.draft;
}

export async function savedRecord(db: pg.Pool | pg.PoolClient, userId: string, designId: string, expectedRevision?: number, lock = false) {
  // Rule publication also locks the product dictionary entry, so the version
  // checked during submission remains current until the project commits.
  const { rows } = await db.query<Saved>(
    `SELECT d.id AS "designId", d.revision, coalesce(d.name, i.item_label) AS title, d.layout, d.draft,
       i.id AS "productSystemId", i.item_value AS "productSystemValue", d.background_job_id AS "backgroundJobId",
       d.concept_job_id AS "conceptJobId", d.layout_job_id AS "layoutJobId", d.reference_asset_ids AS "referenceIds"
     FROM design_records d JOIN dictionary_items i ON i.id=d.product_system_id
     JOIN dictionaries dict ON dict.id=i.dictionary_id AND dict.code='product_system'
     WHERE d.id=$1 AND d.user_id=$2 AND d.status='saved' AND NOT d.archived` + (lock ? ' FOR UPDATE OF d FOR SHARE OF i' : ''),
    [designId, userId],
  );
  const saved = rows[0] ?? fail('RESOURCE_NOT_FOUND', 404);
  if (expectedRevision !== undefined && saved.revision !== expectedRevision) fail('DESIGN_RECORD_CONFLICT');
  if (!saved.layout) fail('DESIGN_DRAFT_LAYOUT_REQUIRED');
  return saved;
}

export async function recalculateDesignQuote(pool: pg.Pool, userId: string, designId: string, expectedRevision: number) {
  const saved = await savedRecord(pool, userId, designId, expectedRevision);
  // saveDesignBom locks and re-checks both the revision and the layout.
  await saveDesignBom(pool, userId, designId, saved.title, saved.layout, expectedRevision);
}

async function quoteModels(
  db: pg.PoolClient,
  saved: Saved,
  userId: string,
  system: ProductSystemContext,
  version: number,
  files: File[],
  omissions: string[],
) {
  const { rows } = await db.query<Model>(
    `SELECT DISTINCT ON (model_type) id, model_type AS "modelType", source_hash AS "sourceHash", layout,
       model_object_key AS "objectKey", preview_object_keys AS previews,
       (design_revision=$3 AND content_hash=encode(sha256(convert_to(layout::text,'UTF8')),'hex')) AS valid
     FROM design_model_jobs WHERE design_id=$1 AND user_id=$2 AND status='succeeded' AND NOT (layout ? 'promotionVersion')
     ORDER BY model_type, created_at DESC, id DESC`,
    [saved.designId, userId, saved.revision],
  );
  // Standalone uploads lack render inputs. Only the images produced by the
  // verified full-model job have a provable relationship to its textures.
  for (const kind of ['full', 'structure']) {
    const job = rows.find(row => row.modelType === kind);
    if (!job?.valid || !system.provider.renderer?.matchesQuoteModel?.(job, saved.layout, saved.draft, version)) {
      omissions.push(kind + (job ? ':stale' : ':missing'));
      continue;
    }
    files.push({ kind, versionId: job.id, objectKey: job.objectKey, mimeType: 'model/gltf-binary' });
    if (kind === 'full') {
      for (const view of ['front', 'left', 'right']) {
        const objectKey = job.previews?.[view];
        if (objectKey) files.push({ kind: view, versionId: job.id, objectKey, mimeType: 'image/png' });
        else omissions.push(view + ':missing');
      }
    }
  }
}

export async function quoteAttachments(db: pg.PoolClient, saved: Saved, userId: string, files: File[], omissions: string[]) {
  if (saved.referenceIds.length) {
    const refs = await db.query<File>(
      `SELECT 'reference' AS kind, a.id AS "versionId", a.object_key AS "objectKey", a.mime_type AS "mimeType"
       FROM unnest($1::uuid[]) WITH ORDINALITY AS r(id,idx)
       JOIN design_concept_assets a ON a.id=r.id AND a.user_id=$2 ORDER BY idx FOR SHARE OF a`,
      [saved.referenceIds, userId],
    );
    files.push(...refs.rows);
    if (refs.rowCount !== saved.referenceIds.length) omissions.push('reference:stale');
  }
  const art = saved.draft?.artwork as Record<string, unknown> | undefined;
  if (art?.source === 'ai' && saved.backgroundJobId) {
    const backgrounds = await db.query<File>(
      `SELECT 'background' AS kind, j.id AS "versionId", r.object_key AS "objectKey", r.mime_type AS "mimeType", r.checksum
       FROM design_background_jobs j JOIN design_background_job_results r ON r.job_id=j.id
       WHERE j.id=$1 AND j.user_id=$2 AND j.status IN ('succeeded','partially_succeeded')
       ORDER BY r.ordinal FOR SHARE OF j,r`,
      [saved.backgroundJobId, userId],
    );
    files.push(...backgrounds.rows);
    if (!backgrounds.rowCount) omissions.push('background:stale');
  }

  async function inline(kind: string, raw: unknown) {
    if (!raw) return;
    const match = typeof raw === 'string' && /^data:image\/(jpeg|png|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(raw);
    if (!match) return void omissions.push(kind + ':stale');
    const inlineData = match[2]!;
    const bytes = Buffer.from(inlineData, 'base64');
    const metadata = await sharp(bytes)
      .metadata()
      .catch(() => null);
    if (metadata?.format !== match[1]) return void omissions.push(kind + ':stale');
    files.push({
      kind,
      versionId: saved.designId,
      objectKey: '',
      mimeType: 'image/' + match[1],
      inlineData,
      checksum: createHash('sha256').update(bytes).digest('hex'),
    });
  }
  await inline('logo', art?.logo);
  await inline('product', art?.product);
  const faces = saved.draft?.faces as Record<string, { image?: unknown }> | undefined;
  for (const wall of saved.layout.walls as { id: string }[]) await inline('face', faces?.[wall.id]?.image);
}

export async function readDesignQuote(
  db: pg.PoolClient,
  userId: string,
  designId: string,
  expectedRevision?: number,
  assets?: SavedAssets,
) {
  const saved = await savedRecord(db, userId, designId, expectedRevision, expectedRevision !== undefined);
  restoreSavedAssets(saved, assets);
  const provider = resolveDesignSystem(saved.productSystemValue);
  const system = { id: saved.productSystemId, code: provider.code, provider };
  provider.validateLayout?.(saved.layout);
  // Draft images are handled separately. Never embed inline data or a signed
  // storage link from a free-text field in a project geometry snapshot.
  if (/data:[\w.+-]+\/[\w.+-]+[;,]|[?&]x-amz-signature=/i.test(JSON.stringify(saved.layout))) fail('DESIGN_DRAFT_LAYOUT_REQUIRED');
  const calculator = await loadCalculator(db, system);
  const calculated = calculator.preview(saved.layout);
  const { rows } = await db.query<Archive>(
    `SELECT v.id, v.revision, v.name, v.layout, v.bom, v.content_hash AS "contentHash",
       CASE WHEN r.bom_version_id IS NOT NULL THEN json_build_object(
         'confirmedBy',r.confirmed_by,'confirmedAt',r.confirmed_at,'description',r.description,'issues',r.issues) END AS review
     FROM design_bom_versions v LEFT JOIN design_bom_reviews r ON r.bom_version_id=v.id
     WHERE v.design_id=$1 ORDER BY v.revision DESC LIMIT 1`,
    [saved.designId],
  );
  const archive = rows[0];
  const omissions: string[] = [];
  const files: File[] = [];
  const matched =
    archive &&
    matchesArchivedBom(archive, system.id, saved.layout, calculated) &&
    !calculated.issues.some(issue => issue.severity === 'error')
      ? archive
      : null;
  if (!matched) omissions.push(archive ? 'bom:stale' : 'bom:missing');
  await quoteModels(db, saved, userId, system, calculator.version, files, omissions);
  await quoteAttachments(db, saved, userId, files, omissions);
  return {
    designId: saved.designId,
    revision: saved.revision,
    title: saved.title,
    layout: saved.layout,
    productSystemId: system.id,
    productSystemCode: system.code,
    conceptJobId: saved.conceptJobId,
    layoutJobId: saved.layoutJobId,
    backgroundJobId: files.some(file => file.kind === 'background') ? saved.backgroundJobId : null,
    bomVersionId: matched?.id ?? null,
    bomRevision: matched?.revision ?? null,
    bom: matched?.bom ?? null,
    issues: calculated.issues,
    review: matched?.review ?? null,
    files,
    omissions,
  };
}
