-- Map known actions exactly. The bundled generation grants covered all five resources.
-- This includes ROLE_ADMIN without widening reduced roles or changing unrelated codes.
WITH mapping(old_code, new_codes) AS (
  VALUES
    ('searches.read', ARRAY['match-records.read']),
    ('searches.detail', ARRAY['match-records.detail']),
    ('search-analytics.read', ARRAY['match-analytics.read']),
    ('bom.read', ARRAY['scheme-boms.read']),
    ('bom.import', ARRAY['scheme-boms.import']),
    ('bom.update', ARRAY['scheme-boms.update']),
    ('bom.delete-item', ARRAY['scheme-boms.delete-item']),
    ('bom.delete', ARRAY['scheme-boms.delete']),
    ('bom.verify', ARRAY['scheme-boms.verify']),
    ('bom.download', ARRAY['scheme-boms.download']),
    ('fs62-bom.read', ARRAY['design-bom.read']),
    ('fs62-bom-rules.read', ARRAY['design-bom-rules.read']),
    ('fs62-bom-rules.write', ARRAY['design-bom-rules.write']),
    ('canvas-templates.read', ARRAY['design-canvas-templates.read']),
    ('canvas-templates.create', ARRAY['design-canvas-templates.create']),
    ('canvas-templates.update', ARRAY['design-canvas-templates.update']),
    ('canvas-templates.enable', ARRAY['design-canvas-templates.enable']),
    ('canvas-templates.disable', ARRAY['design-canvas-templates.disable']),
    ('fixture-models.read', ARRAY['design-fixtures.read']),
    ('fixture-models.create', ARRAY['design-fixtures.create']),
    ('fixture-models.update', ARRAY['design-fixtures.update']),
    ('fixture-models.upload-thumbnail', ARRAY['design-fixtures.upload-thumbnail']),
    ('fixture-models.upload-blend', ARRAY['design-fixtures.upload-blend']),
    ('fixture-models.delete', ARRAY['design-fixtures.delete']),
    ('fs62-renderer-assets.read', ARRAY['design-renderer-assets.read']),
    ('fs62-renderer-assets.upload', ARRAY['design-renderer-assets.upload']),
    ('fs62-renderer-assets.delete', ARRAY['design-renderer-assets.delete']),
    ('generation.read', ARRAY['scheme-generation-jobs.read', 'design-records.read', 'design-concepts.read', 'design-backgrounds.read', 'design-model-jobs.read']),
    ('generation.detail', ARRAY['scheme-generation-jobs.detail', 'design-records.detail', 'design-concepts.detail', 'design-backgrounds.detail', 'design-model-jobs.detail'])
), mapped AS (
  SELECT r.id, ARRAY(
    SELECT DISTINCT target.code
    FROM unnest(r.permission_codes) AS source(code)
    LEFT JOIN mapping m ON m.old_code = source.code
    CROSS JOIN LATERAL unnest(coalesce(m.new_codes, ARRAY[source.code])) AS target(code)
    ORDER BY target.code
  ) AS codes
  FROM admin_roles r
  WHERE EXISTS (SELECT 1 FROM mapping m WHERE m.old_code = ANY(r.permission_codes))
)
UPDATE admin_roles r
SET permission_codes = mapped.codes, revision = r.revision + 1, updated_at = now()
FROM mapped
WHERE mapped.id = r.id AND r.permission_codes IS DISTINCT FROM mapped.codes;
