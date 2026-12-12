ALTER TABLE canvas_artwork_jobs
  ADD COLUMN credit_issue text,
  ADD COLUMN credit_issue_at timestamptz,
  ADD COLUMN credit_checked_at timestamptz;
