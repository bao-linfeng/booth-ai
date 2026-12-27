import type pg from 'pg';
import { transaction } from '../../infra/database.js';
import type { Mapping } from './materials.js';

export async function listMappings(pool: pg.Pool, id: string) {
  const items = await readMappings(pool, id);
  const pending = await pool.query<{ sku: string; sourceUnit: string; productName: string }>(
    'SELECT sku,source_unit AS "sourceUnit",product_name AS "productName" FROM design_pending_materials WHERE product_system_id=$1 ORDER BY sku,source_unit',
    [id],
  );
  return { items, pending: pending.rows };
}
export async function readMappings(db: pg.Pool | pg.PoolClient, id: string, skus?: string[]) {
  const { rows } = await db.query<Mapping>(
    `SELECT sku,erp_code AS "erpCode",product_model AS "productModel",source_unit AS "sourceUnit",
 measurement_kind AS "measurementKind",factor::float8 AS factor FROM design_material_mappings
 WHERE product_system_id=$1 AND ($2::text[] IS NULL OR sku=ANY($2)) ORDER BY sku`,
    [id, skus],
  );
  return rows.map(m => (m.sourceUnit ? m : { sku: m.sku, erpCode: m.erpCode, productModel: m.productModel }));
}
export async function saveMapping(pool: pg.Pool, input: Mapping & { productSystemId: string }) {
  const { productSystemId, sku, erpCode, productModel, measurementKind, factor, sourceUnit } = input;
  const unit = sourceUnit?.trim();
  if ([unit, measurementKind, factor].some(Boolean) && !(unit && measurementKind && factor))
    throw Object.assign(new Error(), { statusCode: 400, reason: 'DESIGN_PROMOTION_UNIT_INVALID' });
  await transaction(pool, async db => {
    const saved = await db.query(
      `INSERT INTO design_material_mappings(product_system_id,sku,erp_code,product_model,source_unit,measurement_kind,factor)
 SELECT i.id,$2,$3,$4,$5,$6,$7 FROM dictionary_items i JOIN dictionaries d ON d.id=i.dictionary_id
 WHERE i.id=$1 AND d.code='product_system'
 ON CONFLICT(product_system_id,sku) DO UPDATE SET erp_code=excluded.erp_code,product_model=excluded.product_model,
 source_unit=excluded.source_unit,measurement_kind=excluded.measurement_kind,factor=excluded.factor`,
      [productSystemId, sku.trim(), erpCode.trim(), productModel.trim(), unit || null, measurementKind, factor],
    );
    if (!saved.rowCount) throw Object.assign(new Error(), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
    if (unit)
      await db.query('DELETE FROM design_pending_materials WHERE product_system_id=$1 AND sku=$2 AND source_unit=$3', [
        productSystemId,
        sku.trim(),
        unit,
      ]);
  });
}
export async function removeMapping(pool: pg.Pool, input: { productSystemId: string; sku: string }) {
  await pool.query('DELETE FROM design_material_mappings WHERE product_system_id=$1 AND sku=$2', [input.productSystemId, input.sku]);
}
