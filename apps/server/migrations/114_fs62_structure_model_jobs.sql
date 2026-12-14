ALTER TABLE fs62_model_jobs
  ADD COLUMN structure_only boolean NOT NULL DEFAULT false;

ALTER TABLE fs62_model_jobs
  DROP CONSTRAINT fs62_model_jobs_check;

ALTER TABLE fs62_model_jobs
  ADD CONSTRAINT fs62_model_jobs_check CHECK (
    (status = 'succeeded') = (model_key IS NOT NULL AND (structure_only OR preview_keys IS NOT NULL))
  );
