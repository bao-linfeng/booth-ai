ALTER TABLE design_records RENAME COLUMN artwork_job_id TO background_job_id;
ALTER TABLE design_model_jobs RENAME COLUMN model_key TO model_object_key;
ALTER TABLE design_model_jobs RENAME COLUMN preview_keys TO preview_object_keys;
ALTER TABLE design_renderer_assets RENAME COLUMN file_name TO filename;
ALTER TABLE design_renderer_assets RENAME COLUMN size_bytes TO byte_size;

-- Preserve both composite indexes and the previous default (false).
ALTER TABLE design_model_jobs DROP CONSTRAINT fs62_model_jobs_check;
ALTER TABLE design_model_jobs RENAME COLUMN structure_only TO model_type;
ALTER TABLE design_model_jobs ALTER COLUMN model_type DROP DEFAULT;
ALTER TABLE design_model_jobs ALTER COLUMN model_type TYPE text
  USING CASE WHEN model_type THEN 'structure' ELSE 'full' END;
ALTER TABLE design_model_jobs ALTER COLUMN model_type SET DEFAULT 'full',
  ADD CONSTRAINT design_model_jobs_model_type_check CHECK (model_type IN ('structure', 'full'));
ALTER TABLE design_model_jobs ADD CONSTRAINT design_model_jobs_result_check CHECK (
  (status = 'succeeded') = (model_object_key IS NOT NULL AND (model_type = 'structure' OR preview_object_keys IS NOT NULL))
);
