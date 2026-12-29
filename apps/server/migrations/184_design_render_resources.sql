-- Legacy jobs have no verifiable input version. Keep their files accessible
-- but never treat them as equivalent to a new, pinned preview.
ALTER TABLE design_model_jobs ADD COLUMN render_resources jsonb
  CHECK (jsonb_typeof(render_resources) = 'object');

CREATE INDEX design_model_jobs_resources_idx ON design_model_jobs
  USING gin (render_resources jsonb_path_ops)
  WHERE status <> 'failed';
