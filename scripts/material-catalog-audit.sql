-- 178 迁移前后均可运行。用行级摘要核对原数据，结果不输出客户信息。
SELECT 'standard_bom', count(*), sum(quantity), sum(unit_price), sum(total_price),
       md5(string_agg((to_jsonb(b) - ARRAY['product_system_id','material_sku','default_unit',
         'reference_price','reference_currency','reference_price_basis'])::text, '' ORDER BY id))
FROM scheme_bom_items b;
SELECT 'mappings', count(*), md5(string_agg(jsonb_build_array(product_system_id,sku,erp_code,
       product_model,source_unit,measurement_kind,factor)::text, '' ORDER BY product_system_id,sku))
FROM design_material_mappings;
SELECT 'projects', count(*), md5(string_agg(jsonb_build_array(design_snapshot,scheme_snapshot,
       materials_snapshot,request_snapshot)::text, '' ORDER BY id)) FROM projects;
SELECT 'quotations', snapshot->>'currency', count(*), sum((snapshot->>'totalAmount')::numeric),
       md5(string_agg(snapshot::text, '' ORDER BY project_id, revision))
FROM project_quotation_revisions GROUP BY 2 ORDER BY 2;
SELECT 'quotation_emails', count(*), md5(string_agg(to_jsonb(e)::text, '' ORDER BY to_jsonb(e)::text))
FROM project_quotation_emails e;
SELECT 'rules', count(*), md5(string_agg(to_jsonb(v)::text, '' ORDER BY product_system_id,version))
FROM design_bom_rule_versions v;
SELECT 'engineering', count(*), md5(string_agg(to_jsonb(v)::text, '' ORDER BY id)) FROM design_bom_versions v;

-- 明细可按体系、来源和定位字段交由维护人处理。旧标准行没有 SKU，不按名称、型号或 ERP 编码猜测。
WITH refs(system_id, origin, location, sku, unit, kind) AS (
  SELECT product_system_id, 'mapping', sku, sku, source_unit, measurement_kind FROM design_material_mappings
  UNION ALL
  SELECT product_system_id, 'rule', version::text, unnest(referenced_skus), NULL, NULL FROM design_bom_rule_versions
  UNION ALL
  SELECT product_system_id, 'draft', revision::text, unnest(referenced_skus), NULL, NULL FROM design_bom_rule_drafts
  UNION ALL
  SELECT d.product_system_id, 'engineering', v.id::text || '/' || r.n, r.item->>'sku', r.item->>'unit', NULL
  FROM design_bom_versions v LEFT JOIN design_records d ON d.id=v.design_id
  CROSS JOIN LATERAL jsonb_array_elements(v.bom->'rows') WITH ORDINALITY r(item,n)
  UNION ALL
  SELECT s.product_system_id, 'standard', s.code || '/' || b.ordinal,
         to_jsonb(b)->>'material_sku', b.source_unit, b.measurement_kind
  FROM scheme_bom_items b JOIN scheme_boms h ON h.id=b.bom_id JOIN schemes s ON s.id=h.scheme_id
)
SELECT i.item_value AS system, r.system_id, r.origin, r.location, r.sku, r.unit,
       i.id IS NULL AS unknown_system, m.sku IS NULL AS unmatched,
       (to_jsonb(m)->>'default_unit') IS NULL AS missing_unit,
       (to_jsonb(m)->>'reference_price') IS NULL AS missing_price,
       (m.source_unit IS NOT NULL AND r.unit IS NOT NULL AND m.source_unit<>r.unit)
         OR (m.measurement_kind IS NOT NULL AND r.kind IS NOT NULL AND m.measurement_kind<>r.kind) AS unit_conflict,
       count(*) OVER (PARTITION BY system_id,origin) AS total
FROM refs r LEFT JOIN dictionary_items i ON i.id=r.system_id
LEFT JOIN design_material_mappings m ON m.product_system_id=r.system_id AND m.sku=r.sku
ORDER BY system,origin,location,r.sku;
