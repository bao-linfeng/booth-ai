ALTER TABLE booth_concept_jobs DROP CONSTRAINT booth_concept_jobs_status_check;
UPDATE booth_concept_jobs SET status = 'failed' WHERE status = 'done';
UPDATE booth_concept_jobs SET selected_round = NULL, selected_index = NULL WHERE status = 'failed';
ALTER TABLE booth_concept_jobs ADD CONSTRAINT booth_concept_jobs_status_check
  CHECK (status IN ('pending', 'queued', 'running', 'settling', 'succeeded', 'partially_succeeded', 'failed'));
ALTER TABLE booth_concept_jobs ADD COLUMN phase text;
ALTER TABLE booth_concept_jobs ADD COLUMN requested_count integer NOT NULL DEFAULT 3 CHECK (requested_count = 3);
ALTER TABLE booth_concept_jobs ADD COLUMN usable_count integer NOT NULL DEFAULT 0 CHECK (usable_count BETWEEN 0 AND 3);
ALTER TABLE booth_concept_jobs ADD COLUMN unit_credits integer CHECK (unit_credits IS NULL OR unit_credits > 0);
ALTER TABLE booth_concept_jobs ADD COLUMN lease_token uuid;
ALTER TABLE booth_concept_jobs ADD COLUMN lease_until timestamptz;
ALTER TABLE booth_concept_jobs ADD COLUMN execution_deadline timestamptz;
ALTER TABLE booth_concept_jobs ADD COLUMN credit_issue text;
ALTER TABLE booth_concept_jobs ADD COLUMN credit_issue_at timestamptz;
ALTER TABLE booth_concept_jobs ADD COLUMN credit_checked_at timestamptz;
ALTER TABLE booth_concept_jobs ADD COLUMN completed_at timestamptz;
ALTER TABLE booth_concept_jobs ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE booth_concept_jobs ADD COLUMN phase_started_at timestamptz;
ALTER TABLE booth_concept_jobs ADD COLUMN model_id uuid REFERENCES ai_models(id) ON DELETE RESTRICT;
ALTER TABLE booth_concept_jobs ADD COLUMN model_revision integer;
ALTER TABLE booth_concept_jobs ALTER COLUMN selected_round DROP NOT NULL;
ALTER TABLE booth_concept_jobs ALTER COLUMN selected_round DROP DEFAULT;
ALTER TABLE booth_concept_jobs ALTER COLUMN selected_index DROP NOT NULL;
ALTER TABLE booth_concept_jobs ALTER COLUMN selected_index DROP DEFAULT;
ALTER TABLE booth_concept_jobs ADD COLUMN selected_asset_id uuid REFERENCES booth_concept_assets(id) ON DELETE SET NULL;
ALTER TABLE booth_concept_jobs ADD CONSTRAINT booth_concept_jobs_selection_pair CHECK (
  (selected_round IS NULL) = (selected_index IS NULL)
);

CREATE TABLE booth_concept_job_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES booth_concept_jobs(id) ON DELETE CASCADE,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 3),
  asset_id uuid NOT NULL REFERENCES booth_concept_assets(id) ON DELETE RESTRICT,
  object_key text NOT NULL,
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, ordinal)
);

CREATE TABLE booth_concept_job_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL UNIQUE REFERENCES booth_concept_jobs(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  picked_at timestamptz
);
CREATE INDEX booth_concept_job_outbox_pending_idx ON booth_concept_job_outbox(created_at) WHERE picked_at IS NULL;

CREATE TABLE booth_concept_job_provider_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES booth_concept_jobs(id) ON DELETE CASCADE,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 3),
  model_id uuid NOT NULL REFERENCES ai_models(id) ON DELETE RESTRICT,
  revision integer NOT NULL,
  status text NOT NULL CHECK (status IN ('submitting', 'result_received', 'succeeded', 'failed', 'unknown')),
  reason text,
  provider_request_id text,
  provider_result_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booth_concept_job_attempts_idx ON booth_concept_job_provider_attempts(job_id, created_at);

ALTER TABLE credit_reservations ADD COLUMN booth_concept_job_id uuid UNIQUE REFERENCES booth_concept_jobs(id) ON DELETE RESTRICT;
ALTER TABLE credit_reservations DROP CONSTRAINT credit_reservations_one_job;
ALTER TABLE credit_reservations ADD CONSTRAINT credit_reservations_one_job CHECK (num_nonnulls(theme_job_id, artwork_job_id, booth_concept_job_id) = 1);
ALTER TABLE credit_transactions ADD COLUMN booth_concept_job_id uuid REFERENCES booth_concept_jobs(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX credit_transactions_booth_concept_job_unique ON credit_transactions(booth_concept_job_id) WHERE booth_concept_job_id IS NOT NULL;
ALTER TABLE credit_transactions DROP CONSTRAINT credit_transactions_kind_check;
ALTER TABLE credit_transactions ADD CONSTRAINT credit_transactions_kind_check
  CHECK (kind IN ('sign_in', 'recharge', 'theme_consume', 'artwork_consume', 'booth_concept_consume'));
