ALTER TABLE design_material_mappings
  ADD COLUMN product_name text NOT NULL DEFAULT '',
  ADD COLUMN default_unit text,
  ADD COLUMN reference_price numeric(18,6),
  ADD COLUMN reference_currency text,
  ADD COLUMN reference_price_basis text,
  ADD COLUMN enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN remark text,
  ADD CONSTRAINT material_default_unit CHECK (
    default_unit IS NULL OR (measurement_kind IS NOT NULL AND
      CASE measurement_kind WHEN 'length' THEN default_unit='m'
                            WHEN 'area' THEN default_unit='m²'
                            ELSE btrim(default_unit)<>'' END)
  ),
  ADD CONSTRAINT material_reference_price CHECK (
    num_nonnulls(reference_price,reference_currency,reference_price_basis)=0 OR
    (num_nonnulls(reference_price,reference_currency,reference_price_basis)=3
      AND default_unit IS NOT NULL AND reference_price>=0 AND reference_price<'Infinity'::numeric
      AND reference_currency IN ('CNY','USD','EUR','GBP','HKD','JPY','KRW','KWD')
      AND reference_price_basis IN ('included','excluded','not_applicable'))
  );

-- 使用既有转换结果的单位。保留未配置计量的旧映射，不能从名称或型号推断单位或价格。
UPDATE design_material_mappings
SET default_unit = CASE measurement_kind
  WHEN 'length' THEN 'm'
  WHEN 'area' THEN 'm²'
  WHEN 'count' THEN CASE WHEN lower(btrim(source_unit)) IN
    ('件','面','樘','套','个','块','根','片','组','台','张','支','只','把','条','对','pcs','pc')
    THEN lower(btrim(source_unit)) ELSE '件' END
  END
WHERE measurement_kind IS NOT NULL;

-- 未映射的工程行也要保留原始体系和 SKU，故不对档案建立强外键。
-- 历史标准行没有 SKU，保留原值并交由人工关联，不能使用 ERP 编码推断。
ALTER TABLE scheme_bom_items
  ADD COLUMN product_system_id uuid REFERENCES dictionary_items(id),
  ADD COLUMN material_sku text,
  ADD COLUMN default_unit text,
  ADD COLUMN reference_price numeric(18,6),
  ADD COLUMN reference_currency text,
  ADD COLUMN reference_price_basis text,
  ADD CONSTRAINT bom_material_identity CHECK (
    (product_system_id IS NULL) = (material_sku IS NULL) AND btrim(material_sku)<>''
  ),
  ADD CONSTRAINT bom_reference_price CHECK (
    num_nonnulls(reference_price,reference_currency,reference_price_basis)=0 OR
    (num_nonnulls(reference_price,reference_currency,reference_price_basis)=3 AND material_sku IS NOT NULL
      AND default_unit IS NOT NULL AND reference_price>=0 AND reference_price<'Infinity'::numeric)
  );
CREATE INDEX scheme_bom_material_idx ON scheme_bom_items(product_system_id,material_sku)
  WHERE material_sku IS NOT NULL;
