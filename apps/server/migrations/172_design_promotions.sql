ALTER TABLE design_material_mappings
  ADD COLUMN source_unit text,
  ADD COLUMN measurement_kind text,
  ADD COLUMN factor numeric,
  ADD CONSTRAINT mapped_unit CHECK (
    num_nonnulls(source_unit,measurement_kind,factor)=0 OR
    (num_nonnulls(source_unit,measurement_kind,factor)=3 AND btrim(source_unit)<>''
     AND measurement_kind IN ('count','length','area') AND factor>0)
  );

CREATE TABLE design_promotions (
  request_key uuid PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES admins(id),
  input_hash text NOT NULL,
  input jsonb NOT NULL,
  full_model_job_id uuid,
  scheme_id uuid REFERENCES schemes(id) ON DELETE SET NULL,
  scheme_code text,
  batch_id uuid,
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CHECK ((scheme_code IS NULL)=(completed_at IS NULL))
);
CREATE UNIQUE INDEX design_promotions_scheme ON design_promotions(scheme_id);
CREATE TABLE design_promotion_files (
  object_key text PRIMARY KEY,
  batch_id uuid NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '1 hour'
);
CREATE INDEX design_promotion_files_expiry ON design_promotion_files(expires_at);
CREATE TABLE design_pending_materials (
  product_system_id uuid NOT NULL REFERENCES dictionary_items(id),
  sku text NOT NULL,
  source_unit text NOT NULL,
  product_name text NOT NULL,
  PRIMARY KEY(product_system_id,sku,source_unit)
);

WITH additions AS (
  SELECT ARRAY['schemes.promote-from-design','design-material-mappings.read','design-material-mappings.update'] AS codes
)
UPDATE admin_roles SET permission_codes=permission_codes || ARRAY(
 SELECT code FROM unnest(additions.codes) code WHERE NOT code=ANY(permission_codes)
), revision=revision+1,updated_at=now()
FROM additions WHERE name='ROLE_ADMIN' AND NOT permission_codes @> additions.codes;
