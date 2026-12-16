CREATE TABLE fs62_renderer_assets (
  asset_key text PRIMARY KEY,
  category text NOT NULL CHECK (category IN ('scene', 'parts-library', 'stl')),
  object_key text NOT NULL UNIQUE,
  file_name text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  updated_by uuid REFERENCES admins(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX fs62_renderer_assets_category_idx ON fs62_renderer_assets (category, asset_key);
