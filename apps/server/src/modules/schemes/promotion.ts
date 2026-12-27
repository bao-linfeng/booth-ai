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

async function registerAssets(client: pg.PoolClient, schemeId: string, { assets, adminId }: PromotionInput) {
  const remaining = new Map(assetSlots);
  for (const file of assets) {
    const slot = remaining.get(file.originalFilename);
    if (!slot || (slot.type === 'rendering' && (!file.widthPx || !file.heightPx))) throw bomError('INVALID_INPUT', 400);
    remaining.delete(file.originalFilename);
    await client.query(
      `WITH asset AS (
        INSERT INTO scheme_baseline_assets (scheme_id, type, name, sort_order, created_by, updated_by)
        VALUES ($1,$2,$3,$4,$5,$5) RETURNING id
      )
      INSERT INTO asset_versions (asset_id,object_key,original_filename,mime_type,byte_size,checksum,width_px,height_px,created_by)
      SELECT id,$6,$7,$8,$9,$10,$11,$12,$5 FROM asset`,
      [
        schemeId,
        slot.type,
        slot.name,
        slot.order,
        adminId,
        file.objectKey,
        file.originalFilename,
        file.mimeType,
        file.byteSize,
        file.checksum,
        file.widthPx,
        file.heightPx,
      ],
    );
  }
  remaining.delete('structure.glb');
  if (remaining.size) throw bomError('INVALID_INPUT', 400);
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

export async function getDesignTemplateSummary(pool: pg.Pool, schemeId: string) {
  const result = await pool.query<TemplateSummary>(
    `SELECT revision, schema_version AS "schemaVersion", source_design_id AS "sourceDesignId", source_design_revision AS "sourceDesignRevision",
       mode, content_hash AS "contentHash", created_at AS "createdAt", created_by AS "createdBy"
     FROM scheme_design_templates WHERE scheme_id=$1 ORDER BY revision DESC LIMIT 1`,
    [schemeId],
  );
  return result.rows[0] ?? null;
}
