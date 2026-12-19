ALTER TABLE fs62_bom_designs
  ADD COLUMN name text,
  ADD COLUMN layout jsonb,
  ADD COLUMN draft jsonb,
  ADD COLUMN concept_job_id uuid REFERENCES booth_concept_jobs(id) ON DELETE SET NULL,
  ADD COLUMN artwork_job_id uuid REFERENCES canvas_artwork_jobs(id) ON DELETE SET NULL,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX fs62_design_owner_updated_idx ON fs62_bom_designs(user_id, updated_at DESC, id DESC);
CREATE INDEX fs62_model_design_idx ON fs62_model_jobs(design_id, created_at DESC);

-- Older designs have no timestamps. Use the actual production history where available.
WITH history AS (
  SELECT design_id, min(created_at) AS first_at, max(created_at) AS last_at
  FROM (
    SELECT design_id, created_at FROM fs62_bom_versions
    UNION ALL SELECT design_id, created_at FROM fs62_model_jobs
    UNION ALL SELECT design_id, created_at FROM fs62_renderings
  ) events GROUP BY design_id
)
UPDATE fs62_bom_designs d SET created_at = h.first_at, updated_at = h.last_at
FROM history h WHERE h.design_id = d.id;
