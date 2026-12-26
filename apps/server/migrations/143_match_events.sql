CREATE TABLE match_tracking (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  started_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO match_tracking DEFAULT VALUES;

CREATE TABLE match_events (
  match_id uuid NOT NULL REFERENCES match_records(id) ON DELETE CASCADE,
  scheme_code text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('detail','inquiry')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(match_id,scheme_code,kind)
);

CREATE INDEX scheme_theme_jobs_match_scheme_time_idx ON scheme_theme_jobs(match_id,scheme_code,created_at) WHERE match_id IS NOT NULL;
