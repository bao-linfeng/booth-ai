CREATE TABLE fs62_renderings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  design_id uuid NOT NULL REFERENCES fs62_bom_designs(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  images jsonb NOT NULL CHECK (
    jsonb_typeof(images) = 'object'
    AND images ?& ARRAY['front', 'left', 'right']
    AND images - ARRAY['front', 'left', 'right']::text[] = '{}'::jsonb
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (design_id, revision)
);

CREATE INDEX fs62_renderings_latest_idx ON fs62_renderings (design_id, revision DESC);
