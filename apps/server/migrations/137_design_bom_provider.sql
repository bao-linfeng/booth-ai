-- Classify by exact key sets. Unknown shapes fail the NOT NULL check instead of acquiring a guessed schema.
ALTER TABLE design_bom_rule_versions ADD COLUMN publication_review jsonb;

ALTER TABLE design_bom_rule_versions ADD COLUMN schema_version integer CHECK(schema_version>0),
 ADD COLUMN referenced_skus text[];
UPDATE design_bom_rule_versions SET schema_version=CASE
 WHEN settings ?& ARRAY['deckMm','longEdgeThresholdMm','columnCapExposureMm','cornerGraphicExtensionMm','archOutsideGraphicMm','archInsideGraphicMm','rules'] AND settings - ARRAY['deckMm','longEdgeThresholdMm','columnCapExposureMm','cornerGraphicExtensionMm','archOutsideGraphicMm','archInsideGraphicMm','rules'] = '{}'::jsonb THEN 1
 WHEN settings ?& ARRAY['deckMm','longEdgeThresholdMm','columnCapExposureMm','cornerGraphicExtensionMm','archOutsideGraphicMm','archInsideGraphicMm','rules','frames','doors','splitting','connections','middleBolt','columnSku','capSku','topCaps','bottomCaps','graphicSku','hemMm','trimMm','carpetSku','wastePercent','areaDecimals','fixtureUnits'] AND settings - ARRAY['deckMm','longEdgeThresholdMm','columnCapExposureMm','cornerGraphicExtensionMm','archOutsideGraphicMm','archInsideGraphicMm','rules','frames','doors','splitting','connections','middleBolt','columnSku','capSku','topCaps','bottomCaps','graphicSku','hemMm','trimMm','carpetSku','wastePercent','areaDecimals','fixtureUnits'] = '{}'::jsonb THEN 2 END
 WHERE jsonb_typeof(settings->'rules')='array';
ALTER TABLE design_bom_rule_versions ALTER COLUMN schema_version SET NOT NULL;
-- v1 lacks material configuration. Include the immutable references from migration 136.
UPDATE design_bom_rule_versions SET referenced_skus=ARRAY(
 SELECT DISTINCT btrim(sku) FROM (
 SELECT jsonb_array_elements_text(jsonb_path_query_array(settings,'$.**.sku'::jsonpath, '{}',true)) AS sku
 UNION ALL SELECT unnest(ARRAY['FS62-4Y992×496','FS62-4Y992×992',settings->>'columnSku',settings->>'capSku',settings->>'graphicSku',settings->>'carpetSku'])
 UNION ALL SELECT unnest(ARRAY['FS62-310x1488','FS62-310x1984','FS62-310x2480','FS62-310x2976','FS62-310x496','FS62-310x992','FS62-496x1488','FS62-496x1984','FS62-496x2480','FS62-496x2976','FS62-496x496','FS62-496x992','FS62-992x1488','FS62-992x1984','FS62-992x1984M','FS62-992x2418M','FS62-992x2480','FS62-992x2480M','FS62-992x2976','FS62-992x2976M','FS62-992x992','FS62-AC0001','FS62-AC0002','FS62-AC0014','FS62-AC0015','FS62-AC0016','FS62-AC0017','FS62-AC0027','FS62-AC0031','MCZ-02','W3094']) WHERE schema_version=1
 ) refs WHERE btrim(sku)<>'' ORDER BY 1
);
ALTER TABLE design_bom_rule_versions ALTER COLUMN referenced_skus SET NOT NULL;
CREATE INDEX design_bom_rule_versions_skus ON design_bom_rule_versions USING gin(referenced_skus);

ALTER TABLE design_bom_rule_drafts ADD COLUMN schema_version integer CHECK(schema_version>0),
 ADD COLUMN referenced_skus text[];
UPDATE design_bom_rule_drafts SET schema_version=CASE
 WHEN settings ?& ARRAY['deckMm','longEdgeThresholdMm','columnCapExposureMm','cornerGraphicExtensionMm','archOutsideGraphicMm','archInsideGraphicMm','rules'] AND settings - ARRAY['deckMm','longEdgeThresholdMm','columnCapExposureMm','cornerGraphicExtensionMm','archOutsideGraphicMm','archInsideGraphicMm','rules'] = '{}'::jsonb THEN 1
 WHEN settings ?& ARRAY['deckMm','longEdgeThresholdMm','columnCapExposureMm','cornerGraphicExtensionMm','archOutsideGraphicMm','archInsideGraphicMm','rules','frames','doors','splitting','connections','middleBolt','columnSku','capSku','topCaps','bottomCaps','graphicSku','hemMm','trimMm','carpetSku','wastePercent','areaDecimals','fixtureUnits'] AND settings - ARRAY['deckMm','longEdgeThresholdMm','columnCapExposureMm','cornerGraphicExtensionMm','archOutsideGraphicMm','archInsideGraphicMm','rules','frames','doors','splitting','connections','middleBolt','columnSku','capSku','topCaps','bottomCaps','graphicSku','hemMm','trimMm','carpetSku','wastePercent','areaDecimals','fixtureUnits'] = '{}'::jsonb THEN 2 END
 WHERE jsonb_typeof(settings->'rules')='array';
ALTER TABLE design_bom_rule_drafts ALTER COLUMN schema_version SET NOT NULL;
-- v1 lacks material configuration. Include the immutable references from migration 136.
UPDATE design_bom_rule_drafts SET referenced_skus=ARRAY(
 SELECT DISTINCT btrim(sku) FROM (
 SELECT jsonb_array_elements_text(jsonb_path_query_array(settings,'$.**.sku'::jsonpath, '{}',true)) AS sku
 UNION ALL SELECT unnest(ARRAY['FS62-4Y992×496','FS62-4Y992×992',settings->>'columnSku',settings->>'capSku',settings->>'graphicSku',settings->>'carpetSku'])
 UNION ALL SELECT unnest(ARRAY['FS62-310x1488','FS62-310x1984','FS62-310x2480','FS62-310x2976','FS62-310x496','FS62-310x992','FS62-496x1488','FS62-496x1984','FS62-496x2480','FS62-496x2976','FS62-496x496','FS62-496x992','FS62-992x1488','FS62-992x1984','FS62-992x1984M','FS62-992x2418M','FS62-992x2480','FS62-992x2480M','FS62-992x2976','FS62-992x2976M','FS62-992x992','FS62-AC0001','FS62-AC0002','FS62-AC0014','FS62-AC0015','FS62-AC0016','FS62-AC0017','FS62-AC0027','FS62-AC0031','MCZ-02','W3094']) WHERE schema_version=1
 ) refs WHERE btrim(sku)<>'' ORDER BY 1
);
ALTER TABLE design_bom_rule_drafts ALTER COLUMN referenced_skus SET NOT NULL;
CREATE INDEX design_bom_rule_drafts_skus ON design_bom_rule_drafts USING gin(referenced_skus);
