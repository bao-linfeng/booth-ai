-- This row serializes identity transitions and draft writes for one browser.
CREATE TABLE design_browsers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  guest_hash text NOT NULL,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE design_records
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN status text NOT NULL DEFAULT 'saved',
  ADD COLUMN browser_id uuid REFERENCES design_browsers(id),
  ADD COLUMN origin_browser_id uuid REFERENCES design_browsers(id),
  ADD COLUMN request_id uuid,
  ADD COLUMN source_type text,
  ADD COLUMN source_design_id uuid REFERENCES design_records(id) ON DELETE SET NULL,
  ADD COLUMN reference_asset_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN generation_input jsonb,
  ADD COLUMN layout_job_id uuid,
  ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  ADD COLUMN saved_at timestamptz,
  ADD COLUMN discarded_at timestamptz;

-- Preserve both existing designs and job placeholders, including their foreign keys.
UPDATE design_records SET saved_at = updated_at;
ALTER TABLE design_records
  ALTER COLUMN saved_at SET DEFAULT now(),
  ADD CONSTRAINT design_record_state CHECK (
    (status = 'saved' AND user_id IS NOT NULL AND saved_at IS NOT NULL AND discarded_at IS NULL AND browser_id IS NULL)
    OR (status = 'draft' AND saved_at IS NULL AND discarded_at IS NULL AND request_id IS NOT NULL
        AND source_type IS NOT NULL AND (user_id IS NOT NULL OR (browser_id IS NOT NULL AND source_type = 'blank')))
    OR (status = 'discarded' AND discarded_at IS NOT NULL AND saved_at IS NULL AND browser_id IS NULL)
  ),
  ADD CONSTRAINT design_browser_scope CHECK (browser_id IS NULL OR (origin_browser_id IS NOT NULL AND browser_id = origin_browser_id));

CREATE UNIQUE INDEX uq_design_records_active_browser ON design_records(browser_id)
  WHERE status = 'draft' AND browser_id IS NOT NULL;
CREATE UNIQUE INDEX uq_design_records_create_request ON design_records(origin_browser_id, request_id)
  WHERE request_id IS NOT NULL;
CREATE INDEX design_paused_drafts ON design_records(origin_browser_id, user_id)
  WHERE status = 'draft' AND browser_id IS NULL;
