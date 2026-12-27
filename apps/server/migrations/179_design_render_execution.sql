ALTER TABLE design_model_jobs
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN max_attempts integer,
  ADD COLUMN dispatch_version integer NOT NULL DEFAULT 0,
  ADD COLUMN next_retry_at timestamptz,
  ADD COLUMN execution_id uuid,
  ADD COLUMN heartbeat_at timestamptz,
  ADD COLUMN lease_expires_at timestamptz;

-- dispatch_version fences each delivery, including resumes of the same Blender execution.
CREATE TABLE design_model_job_attempts (
  job_id uuid NOT NULL REFERENCES design_model_jobs(id) ON DELETE CASCADE,
  dispatch_version integer NOT NULL,
  execution_id uuid NOT NULL,
  renderer text NOT NULL,
  queued_at timestamptz NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  outcome text CHECK (outcome IN ('succeeded','failed','retry','busy','interrupted')),
  error_code text,
  PRIMARY KEY (job_id, dispatch_version)
);
CREATE INDEX design_model_job_attempts_time_idx ON design_model_job_attempts(started_at);
CREATE INDEX design_model_jobs_lease_idx ON design_model_jobs(lease_expires_at) WHERE status='running';
