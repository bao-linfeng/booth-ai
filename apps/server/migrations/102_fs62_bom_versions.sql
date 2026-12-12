CREATE TABLE fs62_bom_designs (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE fs62_bom_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  design_id uuid NOT NULL REFERENCES fs62_bom_designs(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  name text NOT NULL,
  layout jsonb NOT NULL,
  bom jsonb NOT NULL,
  content_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (design_id, revision)
);

CREATE INDEX fs62_bom_versions_created_idx ON fs62_bom_versions (created_at DESC, id DESC);

UPDATE admin_roles
SET permission_codes = array_append(permission_codes, 'fs62-bom.read'),
    revision = revision + 1, updated_at = now()
WHERE name = 'ROLE_ADMIN' AND NOT ('fs62-bom.read' = ANY(permission_codes));
