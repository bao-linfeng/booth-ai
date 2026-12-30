import type pg from 'pg';
import { readMappings } from '../design-materials/mappings.js';
import { findBom } from '../schemes/bom/repository.js';
import { projectError, type QuoteInput } from './domain.js';
import { loadCandidatePool, loadCatalog } from '../match/records/repository.js';
import { matchSchemes } from '../match/records/match.js';
import { isEmpty, validateRequirement, type Requirement } from '../match/domain.js';
import { readyArtworkFiles } from '../generation/artwork/queries.js';
import { checkSchemeMaterials, loadReadinessSummary } from '../schemes/readiness.js';

export interface AssetSnapshot {
  assetId: string;
  versionId: string;
  type: string;
  name: string;
  revision: number;
  objectKey: string;
  checksum: string;
  filename: string;
  mimeType: string;
  metadata: Record<string, unknown>;
}
export interface BomSnapshotItem {
  productSystemId?: string | null;
  sku?: string;
  measurementKind?: string | null;
  sourceQuantity?: string | number;
  sourceUnit?: string;
  sourceSheet?: string | null;
  sourceRow?: number | null;
  sources?: unknown[];
  defaultUnit?: string | null;
  referencePrice?: string | null;
  referenceCurrency?: string | null;
  referencePriceBasis?: string | null;
  unitPrice?: string | null;
  totalPrice?: string | null;
  id: string;
  ordinal: number;
  productName: string;
  productModel: string | null;
  specificationMm: string | null;
  quantity: string;
  pricingUnit: string;
  erpCode: string | null;
}
export interface SchemeSnapshot {
  code: string;
  name: string;
  revision: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  openingCount: number;
  selectedTheme: (NonNullable<QuoteInput['themeSelection']> & { asset: AssetSnapshot }) | null;
  renderings: AssetSnapshot[];
}
export interface MaterialsSnapshot {
  bom: { status: string; revision: number | null; contentHash: string | null; verifiedAt: string | null; items: BomSnapshotItem[] };
  drawings: { status: string; revision: number | null; assets: AssetSnapshot[] };
  artworks: { status: string; revision: number | null; assets: AssetSnapshot[]; artworkJobId?: string; mappingStatus?: string };
}

interface SchemeQueryRow {
  id: string;
  code: string;
  name: string;
  revision: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  openingCount: number;
  publishStatus: string;
  verificationStatus: string;
  areaM2: string | null;
  productSystemId: string | null;
}

async function readScheme(client: pg.PoolClient, schemeCode: string, lock: boolean) {
  const scheme = (
    await client.query<SchemeQueryRow>(
      `SELECT id, code, name, revision,
       length_mm AS "lengthMm", width_mm AS "widthMm", height_mm AS "heightMm",
       opening_count AS "openingCount", publish_status AS "publishStatus",
       verification_status AS "verificationStatus",
       area_sqm::text AS "areaM2",
       product_system_id::text AS "productSystemId"
     FROM schemes WHERE code=$1 ${lock ? 'FOR NO KEY UPDATE' : ''}`,
      [schemeCode],
    )
  ).rows[0];
  if (!scheme) throw projectError('SCHEME_UNAVAILABLE');
  return scheme;
}

export async function previewScheme(client: pg.PoolClient, schemeCode: string) {
  const scheme = await readScheme(client, schemeCode, false);
  const { readiness, bomRevision } = await loadReadinessSummary(client, scheme);
  if (!readiness.canSelect) throw projectError('SCHEME_UNAVAILABLE');
  return {
    schemeCode: scheme.code,
    schemeRevision: scheme.revision,
    bomRevision,
    drawingRevision: scheme.revision,
    artworkRevision: scheme.revision,
    materialsStatus: { bom: 'available', drawings: 'available', artworks: 'available' },
  };
}

export async function captureScheme(
  client: pg.PoolClient,
  input: Pick<
    QuoteInput,
    | 'schemeCode'
    | 'schemeRevision'
    | 'bomRevision'
    | 'drawingRevision'
    | 'artworkRevision'
    | 'artworkJobId'
    | 'themeSelection'
    | 'requirementContext'
  >,
  userId: string | null,
) {
  const scheme = await readScheme(client, input.schemeCode, true);
  if (input.schemeRevision !== undefined && input.schemeRevision !== scheme.revision) throw projectError('SCHEME_REVISION_CHANGED');

  const bom = await findBom(client, scheme.id, true);
  if (input.bomRevision !== undefined && bom?.revision !== input.bomRevision) throw projectError('BOM_REVISION_CHANGED');
  const { readiness, assets: rows } = await checkSchemeMaterials(client, scheme, bom?.status === 'verified', true);
  if (!readiness.canSelect || !bom) throw projectError('SCHEME_UNAVAILABLE');
  const assets: AssetSnapshot[] = rows.map(row => {
    if (
      !row.versionId ||
      !row.objectKey ||
      row.checksum == null ||
      row.originalFilename == null ||
      row.mimeType == null ||
      row.name === undefined ||
      row.revision === undefined ||
      row.metadata === undefined
    )
      throw projectError('SCHEME_UNAVAILABLE');
    return {
      assetId: row.id,
      type: row.type,
      name: row.name,
      revision: row.revision,
      metadata: row.metadata,
      versionId: row.versionId,
      objectKey: row.objectKey,
      checksum: row.checksum,
      filename: row.originalFilename,
      mimeType: row.mimeType,
    };
  });
  if (input.themeSelection && input.artworkRevision !== undefined) throw projectError('INVALID_INPUT', 400);
  if (input.artworkJobId && (!input.themeSelection || !userId)) throw projectError('INVALID_INPUT', 400);
  const drawings = assets.filter(asset => asset.type === 'drawing');
  const artworks = assets.filter(asset => asset.type === 'artwork');
  if (input.drawingRevision !== undefined && input.drawingRevision !== scheme.revision) throw projectError('DRAWING_REVISION_CHANGED');
  if (input.artworkRevision !== undefined && input.artworkRevision !== scheme.revision) throw projectError('ARTWORK_REVISION_CHANGED');
  let selectedTheme: SchemeSnapshot['selectedTheme'] = null;
  if (input.themeSelection) {
    const selection = input.themeSelection;
    const job = (
      await client.query<{ resultId: string; revision: number; status: string }>(
        `SELECT selected_result_id AS "resultId",selection_revision AS revision,status
      FROM scheme_theme_jobs WHERE id=$1 AND user_id=$2 AND scheme_code=$3 FOR UPDATE`,
        [selection.themeJobId, userId, scheme.code],
      )
    ).rows[0];
    if (
      !job ||
      !['succeeded', 'partially_succeeded'].includes(job.status) ||
      job.resultId !== selection.resultId ||
      job.revision !== selection.selectionRevision
    )
      throw projectError('THEME_SELECTION_CHANGED');
    const asset = (
      await client.query<AssetSnapshot>(
        `SELECT a.id AS "assetId",a.type,a.name,a.revision,a.metadata,
      v.id AS "versionId",v.object_key AS "objectKey",v.checksum,v.original_filename AS filename,v.mime_type AS "mimeType"
      FROM scheme_theme_job_results r JOIN scheme_assets a ON a.id=r.asset_id
      JOIN asset_versions v ON v.id=r.asset_version_id AND v.asset_id=a.id
      WHERE r.id=$1 AND r.job_id=$2 AND v.byte_size>0
        AND a.source='theme_generation' AND a.visibility='private' AND a.owner_user_id=$3`,
        [selection.resultId, selection.themeJobId, userId],
      )
    ).rows[0];
    if (!asset) throw projectError('THEME_SELECTION_CHANGED');
    selectedTheme = { ...selection, asset };
  }
  const generatedArtworks =
    input.artworkJobId && input.themeSelection && userId
      ? await readyArtworkFiles(client, userId, input.artworkJobId, { schemeCode: scheme.code, ...input.themeSelection })
      : [];
  // Only a verified row's explicit system + SKU can select a current price.
  // The BOM quantity is already normalized, and its manual price has no currency/tax metadata.
  const skus = bom.items.flatMap(item => (item.materialSku && item.productSystemId === scheme.productSystemId ? [item.materialSku] : []));
  const mappings = new Map(
    scheme.productSystemId && skus.length
      ? (await readMappings(client, scheme.productSystemId, skus)).map(mapping => [mapping.sku, mapping])
      : [],
  );
  const materials: MaterialsSnapshot = {
    bom: {
      status: 'available',
      revision: bom.revision,
      contentHash: bom.contentHash,
      verifiedAt: bom.verifiedAt,
      items: bom.items.map(item => {
        const pricingUnit =
          item.measurementKind === 'length' ? 'm' : item.measurementKind === 'area' ? 'm²' : (item.defaultUnit ?? item.sourceUnit);
        const productSystemId = item.productSystemId === scheme.productSystemId ? scheme.productSystemId : null;
        const mapped = item.materialSku && productSystemId ? mappings.get(item.materialSku) : undefined;
        const match = mapped?.measurementKind === item.measurementKind && mapped.defaultUnit === pricingUnit ? mapped : undefined;
        return {
          productSystemId,
          sku: item.materialSku ?? undefined,
          measurementKind: item.measurementKind,
          sourceQuantity: item.sourceQuantity,
          sourceUnit: item.sourceUnit,
          sourceSheet: item.sourceSheet,
          sourceRow: item.sourceRow,
          defaultUnit: match?.defaultUnit ?? null,
          referencePrice: match?.referencePrice ?? null,
          referenceCurrency: match?.referenceCurrency ?? null,
          referencePriceBasis: match?.referencePriceBasis ?? null,
          unitPrice: item.unitPrice,
          totalPrice: item.totalPrice,
          id: item.id,
          ordinal: item.ordinal,
          productName: item.productName,
          productModel: item.productModel,
          specificationMm: item.specificationMm,
          quantity: item.quantity,
          pricingUnit,
          erpCode: item.erpCode,
        };
      }),
    },
    drawings: { status: drawings.length ? 'available' : 'missing', revision: drawings.length ? scheme.revision : null, assets: drawings },
    artworks: generatedArtworks.length
      ? { status: 'available', revision: null, artworkJobId: input.artworkJobId!, mappingStatus: 'unresolved', assets: generatedArtworks }
      : {
          status: selectedTheme ? 'pending' : artworks.length ? 'available' : 'missing',
          revision: selectedTheme ? null : scheme.revision,
          assets: selectedTheme ? [] : artworks,
        },
  };
  const snapshot: SchemeSnapshot = {
    code: scheme.code,
    name: scheme.name,
    revision: scheme.revision,
    lengthMm: scheme.lengthMm,
    widthMm: scheme.widthMm,
    heightMm: scheme.heightMm,
    openingCount: scheme.openingCount,
    selectedTheme,
    renderings: assets.filter(asset => asset.type === 'rendering'),
  };
  const matchingSummary = input.requirementContext
    ? await summarizeMatch(client, scheme.code, input.requirementContext.confirmedRequirements)
    : null;
  return {
    snapshot,
    materials,
    matchingSummary,
    versions: [...assets, ...generatedArtworks, ...(selectedTheme ? [selectedTheme.asset] : [])].map(asset => asset.versionId),
  };
}

/** requirementContext 的匹配摘要：目录与候选池只在带需求上下文时读取（报价上下文查询与无需求的提交不需要） */
async function summarizeMatch(client: pg.PoolClient, schemeCode: string, confirmedRequirements: Requirement) {
  const catalog = await loadCatalog(client);
  const requirement = validateRequirement(confirmedRequirements, catalog);
  const { candidates } = await loadCandidatePool(client, catalog, schemeCode);
  const match = matchSchemes(candidates, requirement, isEmpty(requirement) ? 'random' : 'filtered', false, undefined, catalog.boothSpaces)
    .items[0];
  return {
    matchType: match?.matchType ?? 'unmatched',
    differences: match?.differences ?? [],
    preferenceMisses: match?.preferenceMisses ?? [],
    pendingConfirmations: match?.pendingConfirmations ?? [
      { type: 'missing_field' as const, message: '该方案未满足当前确认条件，需人工重新核对适用性' },
    ],
  };
}
