-- Run once under a write freeze before starting the pre-182 application.
-- Existing immutable fields must match. Only draft attachment can change ownership/version.
BEGIN;
LOCK TABLE design_render_versions, design_renderings IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO design_renderings(id, design_id, design_revision, revision, images, created_at)
SELECT id, design_id, design_revision, revision,
       jsonb_build_object('front', front_key, 'left', left_key, 'right', right_key), created_at
FROM design_render_versions
ON CONFLICT (id) DO UPDATE SET design_id=excluded.design_id,
  design_revision=excluded.design_revision, revision=excluded.revision;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM design_renderings r FULL JOIN design_render_versions v USING (id)
    WHERE (r.id, r.design_id, r.design_revision, r.revision, r.created_at, r.images)
      IS DISTINCT FROM (v.id, v.design_id, v.design_revision, v.revision, v.created_at,
                        jsonb_build_object('front', v.front_key, 'left', v.left_key, 'right', v.right_key))
  ) THEN
    RAISE EXCEPTION 'Design rendering rollback mismatch';
  END IF;
END $$;
COMMIT;
