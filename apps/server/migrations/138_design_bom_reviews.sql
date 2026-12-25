-- One immutable decision per archived BOM. Retain the name as it was at confirmation.
CREATE TABLE design_bom_reviews (
  bom_version_id uuid PRIMARY KEY REFERENCES design_bom_versions(id) ON DELETE CASCADE,
  admin_id uuid REFERENCES admins(id) ON DELETE SET NULL,
  confirmed_by text NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 500),
  issues jsonb NOT NULL CHECK (jsonb_typeof(issues) = 'array')
);
