ALTER TABLE design_model_jobs ADD COLUMN render_manifest jsonb
  CHECK (render_manifest IS NULL OR (model_type = 'full' AND status = 'succeeded' AND jsonb_typeof(render_manifest) = 'object'));
