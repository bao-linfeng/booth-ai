ALTER TABLE schemes ADD COLUMN source_design_id uuid REFERENCES design_records(id) ON DELETE SET NULL;
CREATE INDEX schemes_source_design_idx ON schemes(source_design_id) WHERE source_design_id IS NOT NULL;

CREATE TABLE scheme_design_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_id uuid NOT NULL REFERENCES schemes(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  product_system_id uuid NOT NULL REFERENCES dictionary_items(id),
  schema_version integer NOT NULL CHECK (schema_version > 0),
  source_design_id uuid REFERENCES design_records(id) ON DELETE SET NULL,
  source_design_revision integer NOT NULL CHECK (source_design_revision > 0),
  mode text NOT NULL CHECK (mode IN ('structure', 'full')),
  draft jsonb NOT NULL CHECK (jsonb_typeof(draft) = 'object'),
  layout jsonb NOT NULL CHECK (jsonb_typeof(layout) = 'object'),
  content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL REFERENCES admins(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scheme_id, revision)
);
CREATE INDEX scheme_design_templates_source_idx ON scheme_design_templates(source_design_id);
