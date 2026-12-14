CREATE TABLE fs62_bom_rule_versions (
  version integer PRIMARY KEY CHECK (version > 0),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES admins(id) ON DELETE SET NULL
);

INSERT INTO fs62_bom_rule_versions (version, settings) VALUES (1, '{
  "deckMm": 15,
  "longEdgeThresholdMm": 1984,
  "columnCapExposureMm": 10,
  "cornerGraphicExtensionMm": 58,
  "archOutsideGraphicMm": 807.3,
  "archInsideGraphicMm": 709.9,
  "rules": [{"kind":"review","per":"plan","name":"现场固定、加固和用电配件按搭建条件另核。"}]
}'::jsonb);

UPDATE admin_roles
SET permission_codes = array_cat(permission_codes, ARRAY(
      SELECT code FROM unnest(ARRAY['fs62-bom-rules.read', 'fs62-bom-rules.write']) AS rule_permissions(code)
      WHERE NOT (code = ANY(permission_codes))
    )), revision = revision + 1, updated_at = now()
WHERE name = 'ROLE_ADMIN'
  AND NOT (permission_codes @> ARRAY['fs62-bom-rules.read', 'fs62-bom-rules.write']);
