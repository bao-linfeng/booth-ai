CREATE TABLE IF NOT EXISTS booth_concept_job_directions (
  job_id uuid NOT NULL REFERENCES booth_concept_jobs(id) ON DELETE CASCADE,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 3),
  status text NOT NULL CHECK (status IN ('pending', 'submitting', 'generated', 'succeeded', 'failed')),
  generated_url text,
  reason text,
  provider_request_id text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, ordinal)
);

INSERT INTO booth_concept_job_directions(job_id, ordinal, status, generated_url, reason, provider_request_id, updated_at)
SELECT
  j.id,
  direction.ordinal,
  CASE
    WHEN r.ordinal IS NOT NULL THEN 'succeeded'
    WHEN latest.status IN ('submitting', 'result_received') THEN CASE WHEN latest.status = 'result_received' THEN 'generated' ELSE 'submitting' END
    WHEN latest.status IN ('failed', 'unknown') THEN 'failed'
    WHEN j.status IN ('succeeded', 'partially_succeeded', 'failed') THEN 'failed'
    ELSE 'pending'
  END,
  CASE WHEN r.ordinal IS NULL AND latest.status = 'result_received' THEN latest.provider_result_url ELSE NULL END,
  CASE
    WHEN r.ordinal IS NULL AND latest.status IN ('failed', 'unknown') THEN latest.reason
    WHEN r.ordinal IS NULL AND j.status IN ('succeeded', 'partially_succeeded', 'failed') THEN 'PROCESSING_FAILED'
    ELSE NULL
  END,
  latest.provider_request_id,
  COALESCE(r.created_at, latest.updated_at, j.updated_at, j.created_at)
FROM booth_concept_jobs j
CROSS JOIN generate_series(1, 3) AS direction(ordinal)
LEFT JOIN booth_concept_job_results r ON r.job_id = j.id AND r.ordinal = direction.ordinal
LEFT JOIN LATERAL (
  SELECT a.status, a.reason, a.provider_result_url, a.provider_request_id, a.updated_at
  FROM booth_concept_job_provider_attempts a
  WHERE a.job_id = j.id AND a.ordinal = direction.ordinal
  ORDER BY a.created_at DESC, a.id DESC
  LIMIT 1
) latest ON true
ON CONFLICT (job_id, ordinal) DO NOTHING;

CREATE INDEX IF NOT EXISTS booth_concept_job_directions_status_idx ON booth_concept_job_directions(status, updated_at);
