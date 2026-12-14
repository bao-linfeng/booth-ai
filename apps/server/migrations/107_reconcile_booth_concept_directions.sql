UPDATE booth_concept_job_directions d
SET status = CASE
      WHEN r.ordinal IS NOT NULL THEN 'succeeded'
      WHEN latest.status = 'result_received' THEN 'generated'
      WHEN latest.status = 'submitting' THEN 'submitting'
      WHEN latest.status IN ('failed', 'unknown') THEN 'failed'
      WHEN j.status IN ('succeeded', 'partially_succeeded', 'failed') THEN 'failed'
      ELSE 'pending'
    END,
    generated_url = CASE
      WHEN r.ordinal IS NULL AND latest.status = 'result_received' THEN latest.provider_result_url
      ELSE NULL
    END,
    reason = CASE
      WHEN r.ordinal IS NULL AND latest.status IN ('failed', 'unknown') THEN latest.reason
      WHEN r.ordinal IS NULL AND j.status IN ('succeeded', 'partially_succeeded', 'failed') THEN 'PROCESSING_FAILED'
      ELSE NULL
    END,
    provider_request_id = latest.provider_request_id,
    updated_at = COALESCE(r.created_at, latest.updated_at, j.updated_at, j.created_at)
FROM booth_concept_jobs j
CROSS JOIN generate_series(1, 3) AS ordinal(value)
LEFT JOIN booth_concept_job_results r ON r.job_id = j.id AND r.ordinal = ordinal.value
LEFT JOIN LATERAL (
  SELECT a.status, a.reason, a.provider_result_url, a.provider_request_id, a.updated_at
  FROM booth_concept_job_provider_attempts a
  WHERE a.job_id = j.id AND a.ordinal = ordinal.value
  ORDER BY a.created_at DESC, a.id DESC
  LIMIT 1
) latest ON true
WHERE d.job_id = j.id AND d.ordinal = ordinal.value;
