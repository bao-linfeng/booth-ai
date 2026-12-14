CREATE TABLE fs62_fixture_models (
  id text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{0,63}$'),
  group_name text NOT NULL CHECK (group_name IN ('通用展具', '公司展具')),
  kind text NOT NULL CHECK (kind IN ('counter', 'display', 'meeting', 'other')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  width_mm integer NOT NULL CHECK (width_mm > 0),
  depth_mm integer NOT NULL CHECK (depth_mm > 0),
  height_mm integer NOT NULL CHECK (height_mm > 0),
  publisher text,
  license text,
  sku text CHECK (char_length(sku) <= 64),
  thumbnail_key text,
  blend_key text,
  enabled boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  revision integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES admins(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES admins(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fs62_fixture_models_enabled_sort_idx ON fs62_fixture_models (enabled, sort_order, id);
