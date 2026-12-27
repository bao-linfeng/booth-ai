import type pg from 'pg';
import { transaction } from '../../infra/database.js';
import { domainError } from '../../lib/errors.js';
import { measure, validDefaultUnit, type Mapping } from './materials.js';

type Db = pg.Pool | pg.PoolClient;
export async function readMappings(db: Db, id: string, skus?: string[], includeDisabled = false): Promise<Mapping[]> {
  const { rows } = await db.query<Mapping>(
    `SELECT sku,erp_code AS "erpCode",product_model AS "productModel",source_unit AS "sourceUnit",
 measurement_kind AS "measurementKind",factor::float8 AS factor, product_name AS "productName",
 default_unit AS "defaultUnit",reference_price::text AS "referencePrice",reference_currency AS "referenceCurrency",
 reference_price_basis AS "referencePriceBasis", enabled,remark FROM design_material_mappings
 WHERE product_system_id=$1 AND ($2::text[] IS NULL OR sku=ANY($2)) AND (enabled OR $3) ORDER BY sku`,
    [id, skus, includeDisabled],
  );
  return rows.map(({ sourceUnit, measurementKind, factor, ...m }) => (sourceUnit ? { ...m, sourceUnit, measurementKind, factor } : m));
}

async function references(db: Db, id: string, sku?: string) {
  return (
    await db.query<{ sku: string; label: string; productName: string; sourceUnit: string }>(
      `
 SELECT * FROM (
 SELECT unnest(referenced_skus) AS sku, '已发布规则 v'||version AS label, '' AS "productName", '' AS "sourceUnit"
 FROM design_bom_rule_versions WHERE product_system_id=$1
 UNION ALL SELECT unnest(referenced_skus), '规则草稿 r'||revision, '', '' FROM design_bom_rule_drafts WHERE product_system_id=$1
 UNION ALL SELECT i.material_sku, '标准方案 '||s.code||' · BOM 第 '||i.ordinal||' 行', i.product_name, i.source_unit
 FROM scheme_bom_items i JOIN scheme_boms b ON b.id=i.bom_id JOIN schemes s ON s.id=b.scheme_id
 WHERE i.product_system_id=$1 AND i.material_sku IS NOT NULL
 UNION ALL SELECT DISTINCT line->>'sku','工程 BOM '||left(v.id::text,8),coalesce(line->>'name',''),coalesce(line->>'unit','')
 FROM design_bom_versions v JOIN design_records d ON d.id=v.design_id
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(v.bom->'rows')='array' THEN v.bom->'rows' ELSE '[]' END) line
 WHERE d.product_system_id=$1 AND btrim(line->>'sku')<>''
 ) refs WHERE ($2::text IS NULL OR sku=$2) ORDER BY sku,("sourceUnit"=''),label`,
      [id, sku],
    )
  ).rows;
}
export async function listMappings(db: Db, id: string) {
  const items = await readMappings(db, id, undefined, true);
  const pending = (
    await db.query<{ sku: string; sourceUnit: string; productName: string }>(
      'SELECT sku,source_unit AS "sourceUnit",product_name AS "productName" FROM design_pending_materials WHERE product_system_id=$1 ORDER BY sku,source_unit',
      [id],
    )
  ).rows;
  const known = new Set([...items, ...pending].map(m => m.sku));
  const links = await references(db, id);
  for (const { sku, productName, sourceUnit } of links) {
    if (known.has(sku)) continue;
    pending.push({ sku, productName, sourceUnit });
    known.add(sku);
  }
  return { items, pending, references: links.map(({ sku, label }) => ({ sku, label })) };
}

export function mappingError(m: Mapping, currencies: readonly string[]) {
  const { sourceUnit, measurementKind, factor, defaultUnit, referencePrice, referenceCurrency, referencePriceBasis } = m;
  if (
    !m.sku.trim() ||
    !m.erpCode.trim() ||
    !m.productModel.trim() ||
    Object.values(m).some(v => typeof v === 'string' && (v.length > 1000 || v.includes('\0')))
  )
    return 'MATERIAL_FIELDS_INVALID';
  if (sourceUnit || measurementKind || factor != null || defaultUnit != null) {
    if (
      !sourceUnit?.trim() ||
      !measurementKind ||
      !['length', 'area', 'count'].includes(measurementKind) ||
      !factor ||
      factor <= 0 ||
      factor > 1e9 ||
      (defaultUnit != null && !validDefaultUnit(measurementKind, defaultUnit))
    )
      return 'DESIGN_PROMOTION_UNIT_INVALID';
    const standard = measure(sourceUnit, 1e6);
    if (standard.measurementKind && (standard.measurementKind !== measurementKind || Number(standard.quantity) / 1e6 !== factor))
      return 'DESIGN_PROMOTION_UNIT_INVALID';
  }
  if (referencePrice != null || referenceCurrency != null || referencePriceBasis != null) {
    if (
      !defaultUnit ||
      !referencePrice ||
      !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/.test(referencePrice) ||
      !referenceCurrency ||
      !currencies.includes(referenceCurrency) ||
      !referencePriceBasis ||
      !['included', 'excluded', 'not_applicable'].includes(referencePriceBasis)
    )
      return 'MATERIAL_PRICE_INVALID';
  }
}

export async function lockSystem(db: pg.PoolClient, id: string) {
  const result = await db.query(
    `SELECT i.item_value AS code FROM dictionary_items i JOIN dictionaries d ON d.id=i.dictionary_id
 WHERE i.id=$1 AND d.code='product_system' AND i.enabled AND d.enabled FOR NO KEY UPDATE OF i`,
    [id],
  );
  if (!result.rowCount) throw domainError('RESOURCE_NOT_FOUND', 404);
  return result.rows[0].code as string;
}

export async function writeMappings(db: pg.PoolClient, id: string, items: Mapping[]) {
  await db.query(
    `WITH saved AS (
 INSERT INTO design_material_mappings(product_system_id,sku,erp_code,product_model,source_unit,measurement_kind,factor,
 product_name,default_unit,reference_price,reference_currency,reference_price_basis,enabled,remark)
 SELECT $1,btrim(sku),btrim("erpCode"),btrim("productModel"),btrim("sourceUnit"),"measurementKind",factor,
 coalesce(btrim("productName"),''),"defaultUnit","referencePrice","referenceCurrency","referencePriceBasis",coalesce(enabled,true),remark
 FROM jsonb_to_recordset($2) AS input(sku text,"erpCode" text,"productModel" text,"sourceUnit" text,"measurementKind" text,
 factor numeric,"productName" text,"defaultUnit" text,"referencePrice" numeric,"referenceCurrency" text,"referencePriceBasis" text,
 enabled boolean,remark text)
 ON CONFLICT(product_system_id,sku) DO UPDATE SET erp_code=excluded.erp_code,product_model=excluded.product_model,
 source_unit=excluded.source_unit,measurement_kind=excluded.measurement_kind,factor=excluded.factor,product_name=excluded.product_name,
 default_unit=excluded.default_unit,reference_price=excluded.reference_price,reference_currency=excluded.reference_currency,
 reference_price_basis=excluded.reference_price_basis,enabled=excluded.enabled,remark=excluded.remark
 RETURNING product_system_id,sku,source_unit,enabled)
 DELETE FROM design_pending_materials p USING saved s WHERE s.enabled AND p.product_system_id=s.product_system_id
 AND p.sku=s.sku AND p.source_unit=s.source_unit`,
    [id, JSON.stringify(items)],
  );
}
export async function saveMapping(
  pool: pg.Pool,
  input: Mapping & { productSystemId: string; createOnly?: boolean },
  currencies: readonly string[] = [],
) {
  const error = mappingError(input, currencies);
  if (error) throw domainError(error, 400);
  await transaction(pool, async db => {
    await lockSystem(db, input.productSystemId);
    if (input.createOnly && (await readMappings(db, input.productSystemId, [input.sku.trim()], true)).length)
      throw domainError('MATERIAL_SKU_EXISTS');
    await writeMappings(db, input.productSystemId, [input]);
  });
}
export async function removeMapping(pool: pg.Pool, input: { productSystemId: string; sku: string }) {
  await transaction(pool, async db => {
    await lockSystem(db, input.productSystemId);
    if ((await references(db, input.productSystemId, input.sku)).length) throw domainError('MATERIAL_REFERENCED');
    await db.query('DELETE FROM design_material_mappings WHERE product_system_id=$1 AND sku=$2', [input.productSystemId, input.sku]);
  });
}
