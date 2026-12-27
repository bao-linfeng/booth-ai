ALTER TABLE projects DROP CONSTRAINT projects_source_type_check,
  ADD COLUMN design_id uuid REFERENCES design_records(id) ON DELETE RESTRICT,
  ADD COLUMN design_snapshot jsonb,
  ADD CONSTRAINT projects_source_type_check CHECK (source_type IN ('quote_request','custom_request','design_quote')),
  ADD CONSTRAINT projects_design_snapshot_check CHECK (
    CASE WHEN source_type='design_quote' THEN
      customer_user_id IS NOT NULL AND design_id IS NOT NULL AND scheme_code IS NULL AND scheme_snapshot IS NULL
      AND design_snapshot IS NOT NULL AND (design_snapshot->>'version'='1'
        AND design_snapshot->>'designId'=design_id::text
        AND jsonb_typeof(design_snapshot->'layout')='object'
        AND jsonb_typeof(design_snapshot->'revision')='number'
        AND jsonb_typeof(design_snapshot->'bomVersionId')='string'
        AND jsonb_typeof(design_snapshot->'files')='array'
        AND jsonb_array_length(materials_snapshot#>'{bom,items}')>0) IS TRUE
    ELSE design_id IS NULL AND design_snapshot IS NULL END
  );
-- Historical scheme inquiries can predate the current BOM format.
ALTER TABLE projects ADD CONSTRAINT projects_quote_snapshot_check CHECK (
  source_type <> 'quote_request' OR (scheme_snapshot IS NOT NULL
    AND jsonb_typeof(scheme_snapshot)='object' AND materials_snapshot ? 'bom')
) NOT VALID;
CREATE INDEX projects_design_idx ON projects(design_id, created_at DESC) WHERE design_id IS NOT NULL;

-- No inferred ERP mappings. Only business-approved pairs may be inserted.
CREATE TABLE design_material_mappings (
  product_system_id uuid NOT NULL REFERENCES dictionary_items(id),
  sku text NOT NULL,
  erp_code text NOT NULL CHECK (btrim(erp_code)<>''),
  product_model text NOT NULL,
  PRIMARY KEY (product_system_id,sku)
);

-- Reserve keys before uploading. Only the final project transaction can adopt them.
CREATE TABLE project_design_files (
  object_key text PRIMARY KEY,
  batch_id uuid NOT NULL,
  project_id uuid REFERENCES projects(id) ON DELETE RESTRICT,
  abandoned boolean NOT NULL DEFAULT false,
  expires_at timestamptz DEFAULT now() + interval '1 hour',
  CHECK ((project_id IS NULL) = (expires_at IS NOT NULL))
);
CREATE INDEX project_design_files_pending ON project_design_files(expires_at) WHERE project_id IS NULL;
CREATE INDEX project_design_files_batch ON project_design_files(batch_id);
