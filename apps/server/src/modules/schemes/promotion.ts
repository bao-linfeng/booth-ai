import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { writeAuditLog } from '../../infra/audit.js';
import { digest } from '../../lib/digest.js';
import { bomError } from './bom/errors.js';
import { persistContentHash, saveItems } from './bom/items.js';
import { quantityFor } from './bom/quantity.js';
import { audit } from './bom/support.js';
import type { BomItemInput } from './bom/types.js';
import { validateSchemeDictionaryIds } from './dictionary-ids.js';

interface PromotionInput {
  adminId: string;
  designId: string;
  designRevision: number;
  productSystemId: string;
  mode: 'structure' | 'full';
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  openingCount: number | null;
  draft: unknown;
  layout: unknown;
  schemaVersion: number;
  renderManifest?: Record<string, unknown>;
  assets: {
    originalFilename: string;
    objectKey: string;
    mimeType: string;
    byteSize: number;
    checksum: string;
    widthPx?: number;
    heightPx?: number;
  }[];
  items: {
    id: string;
    productName: string;
    productModel: string;
    specificationMm: string;
    quantity: string;
    sourceQuantity: number;
    sourceUnit: string;
    measurementKind: string | null;
    erpCode: string | null;
    sku: string;
    pricingUnit: string;
    referencePrice: string | null;
    referenceCurrency: string | null;
    referencePriceBasis: string | null;
    sources: unknown[];
  }[];
  conversionVersion: number;
  bomVersionId: string;
}

const assetSlots = new Map([
  ['model.glb', { type: 'model', name: '展台模型', order: 1 }],
  ['structure.glb', { type: 'model', name: '结构模型', order: 2 }],
  ['front.png', { type: 'rendering', name: '正视图', order: 1 }],
  ['left.png', { type: 'rendering', name: '左视图', order: 2 }],
  ['right.png', { type: 'rendering', name: '右视图', order: 3 }],
]);

const supplementalSlots = new Map([
  ['front-mask.png', { type: 'mask', name: '正视图蒙版', order: 1 }],
  ['left-mask.png', { type: 'mask', name: '左视图蒙版', order: 2 }],
  ['right-mask.png', { type: 'mask', name: '右视图蒙版', order: 3 }],
  ['drawing-top.png', { type: 'drawing', name: '俯视图底稿', order: 1 }],
  ['drawing-front.png', { type: 'drawing', name: '正立面底稿', order: 2 }],
  ['drawing-side.png', { type: 'drawing', name: '左立面底稿', order: 3 }],
]);

async function registerAssets(client: pg.PoolClient, schemeId: string, input: PromotionInput) {
  const { assets, adminId, renderManifest } = input;
  const files = new Map(assets.map(file => [file.originalFilename, file]));
  const slots = new Map(assetSlots);
  if (renderManifest) for (const [key, slot] of supplementalSlots) slots.set(key, slot);
  if (!files.has('structure.glb')) slots.delete('structure.glb');
  if (assets.length !== slots.size) throw bomError('INVALID_INPUT', 400);

  const renderings = new Map<number, string>();
  const generatedVersions: Record<string, string> = {};
  for (const [filename, slot] of slots) {
    const file = files.get(filename);
    if (!file || (slot.type !== 'model' && (!file.widthPx || !file.heightPx))) throw bomError('INVALID_INPUT', 400);
    const assetId = randomUUID();
    const versionId = randomUUID();
    if (slot.type === 'rendering') renderings.set(slot.order, assetId);
    if (slot.type === 'mask') {
      const image = files.get(filename.replace('-mask.png', '.png'));
      if (!image || image.widthPx !== file.widthPx || image.heightPx !== file.heightPx) throw bomError('INVALID_INPUT', 400);
    }
    const metadata = slot.type === 'drawing' ? { viewCodes: [['top', 'front', 'left'][slot.order - 1]] } : {};
    generatedVersions[versionId] = filename;
    await client.query(
      `WITH asset AS (
        INSERT INTO scheme_baseline_assets (scheme_id, type, name, sort_order, created_by, updated_by, id, related_asset_id, metadata)
        VALUES ($1,$2,$3,$4,$5,$5,$13,$14,$15) RETURNING id
      )
      INSERT INTO asset_versions (asset_id,object_key,original_filename,mime_type,byte_size,checksum,width_px,height_px,created_by,id)
      SELECT id,$6,$7,$8,$9,$10,$11,$12,$5,$16 FROM asset`,
      [
        schemeId,
        slot.type,
        slot.name,
        slot.order,
        adminId,
        file.objectKey,
        filename,
        file.mimeType,
        file.byteSize,
        file.checksum,
        file.widthPx,
        file.heightPx,
        assetId,
        slot.type === 'mask' ? renderings.get(slot.order) : null,
        metadata,
        versionId,
      ],
    );
  }
  if (renderManifest) {
    await client.query(
      `INSERT INTO scheme_render_batches (scheme_id,design_id,design_revision,manifest,generated_versions) VALUES ($1,$2,$3,$4,$5)`,
      [schemeId, input.designId, input.designRevision, renderManifest, generatedVersions],
    );
  }
}

async function createPendingBom(client: pg.PoolClient, schemeId: string, input: PromotionInput) {
  const { adminId, bomVersionId, conversionVersion } = input;
  const items = input.items.map((line, index): BomItemInput => {
    const { measurementKind, productName, productModel, specificationMm, sourceUnit, erpCode } = line;
    if (measurementKind !== 'count' && measurementKind !== 'length' && measurementKind !== 'area') throw bomError('INVALID_INPUT', 400);
    const original = line.sourceQuantity.toFixed(6);
    let compatible = false;
    // 商用清单只接受固定计量规则，自定义换算按计价单位写入，并保留原始计量信息。
    if (measurementKind !== 'count' || Number.isInteger(line.sourceQuantity)) {
      try {
        compatible = Number(quantityFor(original, measurementKind, sourceUnit)) === Number(line.quantity);
      } catch (error) {
        if (!(error instanceof Error && ['INVALID_INPUT', 'INVALID_QUANTITY'].includes(error.message))) throw error;
      }
    }
    return {
      productName,
      materialSku: line.sku.trim() || null,
      productSystemId: line.sku.trim() ? input.productSystemId : null,
      defaultUnit: line.sku.trim() ? line.pricingUnit : null,
      referencePrice: line.referencePrice,
      referenceCurrency: line.referenceCurrency,
      referencePriceBasis: line.referencePriceBasis,
      productModel,
      specificationMm,
      sourceQuantity: compatible ? original : Number(line.quantity).toFixed(6),
      sourceUnit: compatible ? sourceUnit : { count: '件', length: 'm', area: 'm²' }[measurementKind],
      diffNote: compatible ? null : `原始算量 ${line.sourceQuantity} ${sourceUnit}`,
      measurementKind,
      erpCode,
      sourceSheet: '展台设计算量',
      sourceRow: index + 1,
    };
  });
  const bomId = randomUUID();
  await client.query(
    "INSERT INTO scheme_boms (id, scheme_id, status, created_by, updated_by) VALUES ($1,$2,'pending_verification',$3,$3)",
    [bomId, schemeId, adminId],
  );
  // 每个方案分配独立行 ID，原工程行 ID 与合并前明细按 sourceRow 留在初始变更记录。
  await saveItems(client, { id: bomId, items: [] }, items);
  await persistContentHash(client, schemeId);
  await audit(client, bomId, 0, 'import', '从展台设计转入工程清单', adminId, {
    itemCount: items.length,
    bomVersionId,
    conversionVersion,
    items: input.items,
  });
}

/** 调用方已完成授权、版本锁定、产物校验与复制，此处只在同一事务内登记草稿。 */
export async function createPromotedScheme(client: pg.PoolClient, input: PromotionInput) {
  const {
    adminId,
    designId,
    designRevision,
    productSystemId,
    mode,
    draft,
    layout,
    schemaVersion,
    lengthMm,
    widthMm,
    heightMm,
    openingCount,
  } = input;
  await validateSchemeDictionaryIds(client, { productSystemId });
  if (![lengthMm, widthMm, heightMm].every(value => Number.isSafeInteger(value) && value > 0)) throw bomError('INVALID_INPUT', 400);
  const schemeId = randomUUID();
  const schemeCode = 'D-' + schemeId.replaceAll('-', '').toUpperCase();
  // 不调用常规创建流程，待管理员确认尺寸后再写入选型字典。
  await client.query(
    `INSERT INTO schemes (id,code,name,source,source_design_id,product_system_id,length_mm,width_mm,height_mm,area_sqm,opening_count,publish_status,created_by,updated_by)
     VALUES ($1,$2,$3,'展台设计',$4,$5,$6::int,$7::int,$8,$6::int::numeric*$7::int/1000000,$9,'draft',$10,$10)`,
    [schemeId, schemeCode, `展台设计 ${schemeCode}`, designId, productSystemId, lengthMm, widthMm, heightMm, openingCount, adminId],
  );
  const hash = digest({ draft, layout, schemaVersion, productSystemId });
  await client.query(
    `INSERT INTO scheme_design_templates (scheme_id,product_system_id,schema_version,source_design_id,source_design_revision,mode,draft,layout,content_hash,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      schemeId,
      productSystemId,
      schemaVersion,
      designId,
      designRevision,
      mode,
      JSON.stringify(draft),
      JSON.stringify(layout),
      hash,
      adminId,
    ],
  );
  await registerAssets(client, schemeId, input);
  await createPendingBom(client, schemeId, input);
  await writeAuditLog(client, {
    adminId,
    action: 'scheme.create',
    targetType: 'scheme',
    targetId: schemeCode,
    detail: { revision: 1, source: 'design' },
  });
  return { schemeCode, schemeId };
}

interface TemplateSummary {
  revision: number;
  schemaVersion: number;
  sourceDesignId: string | null;
  sourceDesignRevision: number;
  mode: 'structure' | 'full';
  contentHash: string;
  createdAt: Date;
  createdBy: string;
}

type TemplateRow = TemplateSummary & {
  id: string;
  confirmedRevision: number;
  productSystemId: string;
  draft: Record<string, unknown>;
  layout: Record<string, unknown>;
  scheme: import('./readiness.js').SchemeRow & { name: string; archived: boolean };
};

export async function readSchemeTemplate(db: pg.Pool | pg.PoolClient, code: string, lock: 'share' | 'update' | 'none') {
  const { rows } = await db.query<TemplateRow>(
    `SELECT t.id,t.revision,t.schema_version AS "schemaVersion",t.source_design_id AS "sourceDesignId",
      t.source_design_revision AS "sourceDesignRevision",t.mode,t.content_hash AS "contentHash",t.created_at AS "createdAt",
      t.created_by AS "createdBy",t.confirmed_scheme_revision AS "confirmedRevision",t.product_system_id AS "productSystemId",
      t.draft,t.layout,json_build_object('id',s.id,'code',s.code,'name',s.name,'archived',s.archived,'revision',s.revision,
        'publishStatus',s.publish_status,'verificationStatus',s.verification_status,'lengthMm',s.length_mm,
        'widthMm',s.width_mm,'heightMm',s.height_mm,'areaM2',s.area_sqm::text,'openingCount',s.opening_count,
        'productSystemId',s.product_system_id) AS scheme
     FROM scheme_design_templates t JOIN schemes s ON s.id=t.scheme_id WHERE s.code=$1 ORDER BY t.revision DESC LIMIT 1
     ${lock === 'update' ? 'FOR UPDATE OF s,t' : lock === 'share' ? 'FOR SHARE OF s,t' : ''}`,
    [code],
  );
  return rows[0];
}

export async function confirmSchemeTemplate(db: pg.PoolClient, adminId: string, row: TemplateRow) {
  await db.query('UPDATE scheme_design_templates SET confirmed_scheme_revision=$2 WHERE id=$1', [row.id, row.scheme.revision]);
  await writeAuditLog(db, {
    adminId,
    action: 'scheme.design-template.confirm',
    targetType: 'scheme',
    targetId: row.scheme.code,
    detail: { revision: row.scheme.revision, templateRevision: row.revision, contentHash: row.contentHash },
  });
}

export async function promotedSchemeCodes(pool: pg.Pool, designId: string) {
  const { rows } = await pool.query<{ code: string }>('SELECT code FROM schemes WHERE source_design_id=$1 ORDER BY code', [designId]);
  return rows.map(row => row.code);
}
