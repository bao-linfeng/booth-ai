import type pg from 'pg';
import { digest } from '../../../lib/digest.js';
import { matchesArchivedBom } from '../bom/bom-versions.js';
import type { DesignBom } from '../bom/types.js';
import { loadCalculator, loadPublished } from '../bom-rules/service.js';
import { assertRendererAvailable, enqueueModel } from '../models/model-jobs.js';
import { supplementKinds, renderViews, type RenderManifest } from '../models/supplements.js';
import type { DesignModelType, RenderConfig, RenderLayout } from '../models/types.js';
import { deriveLayout, editableTemplate, officialArtwork, templateFaces } from '../product-systems/fs62/promotion.js';
import { defaultDesignSystem, resolveDesignSystem, systemByCode } from '../product-systems/index.js';
import { unsupported } from '../product-systems/registry.js';
import { fail } from './browser.js';
import { quoteAttachments, savedRecord, restoreSavedAssets, type SavedAssets } from './quote.js';

type Input = {
  designId: string;
  requestKey: string;
  expectedRevision: number;
  mode: 'full' | 'structure';
  fullModelJobId?: string;
  structureModelJobId?: string;
  bomVersionId: string;
  supplements?: boolean;
};
export type PromotionFile = {
  kind: 'full' | 'structure' | (typeof renderViews)[number] | (typeof supplementKinds)[number];
  checksum?: string;
  objectKey: string;
  mimeType: string;
};
type Model = {
  id: string;
  modelType: DesignModelType;
  sourceHash: string;
  layout: RenderLayout;
  objectKey: string;
  manifest: RenderManifest | null;
  previews: Record<string, string> | null;
};
type Saved = Awaited<ReturnType<typeof savedRecord>>;

export async function listPromotionOptions(pool: pg.Pool, designId: string) {
  const { rows } = await pool.query<{
    revision: number;
    fullModelJobId: string | null;
    structureModelJobId: string | null;
    bomVersionId: string | null;
  }>(
    `SELECT d.revision,
   (SELECT j.id FROM design_model_jobs j WHERE j.design_id=d.id AND j.user_id=d.user_id AND j.design_revision=d.revision AND j.status='succeeded'
     AND j.model_type='full' AND NOT (j.layout ? 'promotionVersion') ORDER BY j.created_at DESC,j.id DESC LIMIT 1) AS "fullModelJobId",
   (SELECT j.id FROM design_model_jobs j WHERE j.design_id=d.id AND j.user_id=d.user_id AND j.design_revision=d.revision AND j.status='succeeded'
     AND j.model_type='structure' ORDER BY j.created_at DESC,j.id DESC LIMIT 1) AS "structureModelJobId",
   (SELECT v.id FROM design_bom_versions v WHERE v.design_id=d.id ORDER BY v.revision DESC LIMIT 1) AS "bomVersionId"
  FROM design_records d WHERE d.status='saved' AND NOT d.archived AND d.id=$1`,
    [designId],
  );
  return rows[0] ?? fail('RESOURCE_NOT_FOUND', 404);
}

async function model(db: pg.PoolClient, saved: Saved, userId: string, id: string, kind: DesignModelType) {
  const { rows } = await db.query<Model>(
    `SELECT id,model_type AS "modelType",source_hash AS "sourceHash",layout,model_object_key AS "objectKey",preview_object_keys AS previews,render_manifest AS manifest
   FROM design_model_jobs WHERE id=$1 AND design_id=$2 AND user_id=$3 AND design_revision=$4 AND model_type=$5
    AND status='succeeded' AND content_hash=encode(sha256(convert_to(layout::text,'UTF8')),'hex') FOR SHARE`,
    [id, saved.designId, userId, saved.revision, kind],
  );
  return rows[0] ?? fail('DESIGN_PROMOTION_MODEL_INVALID');
}

// Called inside a short transaction before copying and again before publication
// of the draft. Only the worker renders, using the existing transactional outbox.
export async function readPromotionSource(db: pg.PoolClient, input: Input, config: RenderConfig, assets?: SavedAssets) {
  const { designId, expectedRevision, bomVersionId, structureModelJobId } = input;
  const userId =
    (await db.query<{ user_id: string }>("SELECT user_id FROM design_records WHERE id=$1 AND status='saved'", [designId])).rows[0]
      ?.user_id ?? fail('RESOURCE_NOT_FOUND', 404);
  const saved = await savedRecord(db, userId, designId, expectedRevision, true);
  restoreSavedAssets(saved, assets);
  const provider = resolveDesignSystem(saved.productSystemValue);
  if (provider !== defaultDesignSystem) unsupported();
  const system = { id: saved.productSystemId, code: provider.code, provider };
  const renderer = provider.renderer ?? unsupported();
  const template = editableTemplate(saved.draft, saved.layout);
  const calculator = await loadCalculator(db, system);
  const calculated = calculator.preview(saved.layout);
  const { rows } = await db.query<{ name: string; layout: Record<string, unknown>; bom: DesignBom; contentHash: string; review: unknown }>(
    `SELECT v.name,v.layout,v.bom,v.content_hash AS "contentHash",r.issues AS review
    FROM design_bom_versions v LEFT JOIN design_bom_reviews r ON r.bom_version_id=v.id WHERE v.id=$1 AND v.design_id=$2 FOR SHARE OF v`,
    [bomVersionId, designId],
  );
  const archive = rows[0];
  if (
    !archive ||
    !matchesArchivedBom(archive, system.id, saved.layout, calculated) ||
    !calculated.rows.length ||
    calculated.issues.some(i => i.severity === 'error')
  )
    fail('DESIGN_PROMOTION_BOM_INVALID');
  if (calculated.issues.length && digest(archive.review) !== digest(calculated.issues)) fail('DESIGN_PROMOTION_REVIEW_REQUIRED');
  const files: PromotionFile[] = [];
  const attachments: Parameters<typeof quoteAttachments>[3] = [];
  if (structureModelJobId) {
    const job = await model(db, saved, userId, structureModelJobId, 'structure');
    if (!renderer.matchesQuoteModel?.(job, saved.layout, saved.draft, calculator.version)) fail('DESIGN_PROMOTION_MODEL_INVALID');
    files.push({ kind: 'structure', objectKey: job.objectKey, mimeType: 'model/gltf-binary' });
  }
  const { layout } = template;
  let style = 'coast';
  let prepared: Awaited<ReturnType<typeof renderer.prepare>> | undefined;
  let full: Model | undefined;
  if (input.mode === 'structure') {
    const art = await officialArtwork(db, layout);
    style = art.style;
    prepared = await renderer.prepare(db, { ...layout, structureOnly: false }, art, v => loadPublished(db, system, v));
  } else {
    const original = await model(db, saved, userId, input.fullModelJobId ?? fail('DESIGN_PROMOTION_MODEL_INVALID'), 'full');
    if (!renderer.matchesQuoteModel?.(original, saved.layout, saved.draft, calculator.version)) fail('DESIGN_PROMOTION_MODEL_INVALID');
    const omissions: string[] = [];
    await quoteAttachments(db, saved, userId, attachments, omissions);
    if (omissions.length) fail('DESIGN_PROMOTION_MODEL_INVALID');
    if (!input.supplements) full = original;
    else
      prepared = await renderer.prepare(
        db,
        original.layout,
        {
          artworkFiles: original.layout.artworkFiles ?? {},
          previewFaces: original.layout.previewFaces ?? {},
        },
        v => loadPublished(db, system, v),
      );
  }
  if (!full) {
    await assertRendererAvailable(config);
    if (!prepared) fail('DESIGN_PROMOTION_MODEL_INVALID');
    const replacement = { ...prepared.layout, promotionVersion: input.supplements ? 2 : 1 };
    const hash = digest({ promotion: input.requestKey, designId, expectedRevision });
    const job = await enqueueModel(db, userId, designId, 'full', hash, replacement, prepared.resources, expectedRevision, true);
    if (job.status === 'failed') fail('DESIGN_PROMOTION_RENDER_FAILED');
    if (job.status !== 'succeeded') return { status: 'rendering' as const, fullModelJobId: job.id };
    full = await model(db, saved, userId, job.id, 'full');
  }
  const renderManifest = input.supplements ? (full.manifest ?? fail('DESIGN_PROMOTION_MODEL_INVALID')) : undefined;
  if (
    renderManifest &&
    (renderManifest.designId !== designId ||
      renderManifest.designRevision !== expectedRevision ||
      renderManifest.jobId !== full.id ||
      !full.objectKey.endsWith('/model.glb'))
  )
    fail('DESIGN_PROMOTION_MODEL_INVALID');
  files.push({ kind: 'full', objectKey: full.objectKey, mimeType: 'model/gltf-binary' });
  for (const kind of renderViews) {
    const objectKey = full.previews?.[kind] || fail('DESIGN_PROMOTION_MODEL_INVALID');
    files.push({ kind, objectKey, mimeType: 'image/png' });
  }
  if (renderManifest) {
    const prefix = full.objectKey.slice(0, -'model.glb'.length);
    for (const kind of supplementKinds) files.push({ kind, objectKey: prefix + kind + '.png', mimeType: 'image/png' });
    for (const file of files) {
      if (file.mimeType !== 'image/png') continue;
      const name = file.kind + '.png';
      if (file.objectKey !== prefix + name) fail('DESIGN_PROMOTION_MODEL_INVALID');
      file.checksum = renderManifest.files[name]?.sha256 || fail('DESIGN_PROMOTION_MODEL_INVALID');
    }
  }
  const draft = {
    ...template.draft,
    artwork: { style, source: 'official' },
    faces: await templateFaces(layout, full.layout.artworkFiles ?? {}),
  };
  const schemaVersion = 1;
  const productSystemId = system.id;
  const contentHash = digest({ draft, layout, schemaVersion, productSystemId });
  // Recalculate labels on anonymous geometry. Never forward free-text wall
  // names, recognition notes or the original project brief into the new BOM.
  const bom = calculator.calculate(layout);
  return {
    status: 'ready' as const,
    fullModelJobId: full.id,
    structureModelJobId,
    productSystemId,
    schemaVersion,
    draft,
    layout,
    contentHash,
    lengthMm: layout.width,
    widthMm: layout.depth,
    heightMm: layout.height,
    openingCount: null,
    bom,
    files,
    renderManifest,
    attachments: attachments.filter(a => a.objectKey).map(({ objectKey, versionId, checksum }) => ({ objectKey, versionId, checksum })),
  };
}

// Only v1 FS62 templates can currently be projected back into the editor.
export async function restoreTemplate(
  db: pg.Pool | pg.PoolClient,
  template: {
    draft: Record<string, unknown>;
    layout: Record<string, unknown>;
    productSystemId: string;
    schemaVersion: number;
    contentHash: string;
  },
) {
  const { draft, layout, productSystemId, schemaVersion, contentHash } = template;
  if (schemaVersion !== 1 || digest({ draft, layout, schemaVersion, productSystemId }) !== contentHash) return null;
  try {
    const system = await systemByCode(db, defaultDesignSystem.code);
    if (system.id !== productSystemId) return null;
    const restored = editableTemplate(draft, layout);
    const projected = deriveLayout(restored);
    const artwork = draft.artwork as { style?: unknown } | null;
    const images = draft.faces as Record<string, { image?: unknown }> | null;
    if (typeof artwork?.style !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(artwork.style)) return null;
    const faces: Record<string, { image: string }> = {};
    for (const wall of restored.layout.walls) {
      const image = images?.[wall.id]?.image;
      if (typeof image !== 'string' || !/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(image)) return null;
      faces[wall.id] = { image };
    }
    const calculator = await loadCalculator(db, system);
    if (!calculator.calculate(projected).rows.length) return null;
    return { draft: { ...restored.draft, artwork: { source: 'official', style: artwork.style }, faces }, layout: projected };
  } catch (error) {
    if (error instanceof Error && 'statusCode' in error && (error.statusCode === 400 || error.statusCode === 409)) return null;
    throw error;
  }
}
