CREATE TABLE fs62_model_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  design_id uuid NOT NULL REFERENCES fs62_bom_designs(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'queued', 'running', 'succeeded', 'failed')),
  layout jsonb NOT NULL,
  error_code text,
  error_message text,
  model_key text,
  preview_keys jsonb,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'succeeded') = (model_key IS NOT NULL AND preview_keys IS NOT NULL))
);

CREATE INDEX fs62_model_jobs_user_created_idx ON fs62_model_jobs (user_id, created_at DESC, id DESC);
CREATE INDEX fs62_model_jobs_recovery_idx ON fs62_model_jobs (updated_at, id) WHERE status IN ('pending', 'queued', 'running');

CREATE TABLE fs62_model_job_outbox (
  job_id uuid PRIMARY KEY REFERENCES fs62_model_jobs(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  picked_at timestamptz
);
