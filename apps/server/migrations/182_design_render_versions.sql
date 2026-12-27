-- Stop rendering uploads and draft saves for the cutover. Never rewrite storage keys.
LOCK TABLE design_renderings IN SHARE MODE;

CREATE TABLE design_render_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  design_id uuid NOT NULL REFERENCES design_records(id) ON DELETE CASCADE,
  design_revision integer CHECK (design_revision > 0),
  revision integer NOT NULL CHECK (revision > 0),
  front_key text NOT NULL CHECK (btrim(front_key) <> ''),
  left_key text NOT NULL CHECK (btrim(left_key) <> ''),
  right_key text NOT NULL CHECK (btrim(right_key) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (design_id, revision)
);

INSERT INTO design_render_versions(id, design_id, design_revision, revision, front_key, left_key, right_key, created_at)
SELECT id, design_id, design_revision, revision, images->>'front', images->>'left', images->>'right', created_at
FROM design_renderings;

-- Fail atomically on non-string keys or any other lossy conversion.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM design_renderings r FULL JOIN design_render_versions v USING (id)
    WHERE (r.id, r.design_id, r.design_revision, r.revision, r.created_at, r.images)
      IS DISTINCT FROM (v.id, v.design_id, v.design_revision, v.revision, v.created_at,
                        jsonb_build_object('front', v.front_key, 'left', v.left_key, 'right', v.right_key))
  ) THEN
    RAISE EXCEPTION 'Design rendering migration mismatch';
  END IF;
END $$;
