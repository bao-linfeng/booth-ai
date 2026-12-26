CREATE TABLE design_layout_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  design_id uuid NOT NULL REFERENCES design_records(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  input_revision integer NOT NULL CHECK (input_revision > 0),
  asset_ids uuid[] NOT NULL CHECK (cardinality(asset_ids) BETWEEN 1 AND 6),
  dimensions jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','generating','succeeded','failed','cancelled')),
  stage text CHECK (stage IN ('loading_images','preparing_model','generating','validating')),
  reason text,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (design_id, request_id),
  CHECK ((status = 'succeeded') = (result IS NOT NULL))
);
CREATE INDEX design_layout_running ON design_layout_jobs(updated_at) WHERE status = 'generating';
ALTER TABLE design_records ADD CONSTRAINT design_records_layout_job_fk
  FOREIGN KEY (layout_job_id) REFERENCES design_layout_jobs(id) ON DELETE SET NULL;

-- Keep dispatch retryable until a consumer actually claims the job.
CREATE TABLE design_layout_job_outbox (
  job_id uuid PRIMARY KEY REFERENCES design_layout_jobs(id) ON DELETE CASCADE,
  next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX design_layout_job_due ON design_layout_job_outbox(next_attempt_at);
