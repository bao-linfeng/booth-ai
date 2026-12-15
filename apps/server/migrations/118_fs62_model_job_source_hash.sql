ALTER TABLE fs62_model_jobs
  ADD COLUMN source_hash text;

UPDATE fs62_model_jobs
SET source_hash = content_hash;

ALTER TABLE fs62_model_jobs
  ALTER COLUMN source_hash SET NOT NULL;

CREATE INDEX fs62_model_jobs_source_hash_idx
  ON fs62_model_jobs (user_id, design_id, structure_only, source_hash, created_at DESC, id DESC);
