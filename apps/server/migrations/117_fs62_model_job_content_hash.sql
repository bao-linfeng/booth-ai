ALTER TABLE fs62_model_jobs
  ADD COLUMN content_hash text;

UPDATE fs62_model_jobs
SET content_hash = encode(sha256(convert_to(layout::text, 'UTF8')), 'hex');

ALTER TABLE fs62_model_jobs
  ALTER COLUMN content_hash SET NOT NULL;

CREATE INDEX fs62_model_jobs_content_hash_idx
  ON fs62_model_jobs (user_id, design_id, structure_only, content_hash, created_at DESC, id DESC);
