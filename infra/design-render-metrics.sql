-- 单节点运行概况。应用任务与投递次数分开统计，避免把容量退让算作渲染失败。
SELECT count(*) FILTER (WHERE status IN ('pending','queued')) AS waiting,
       count(*) FILTER (WHERE status='running') AS running,
       count(*) FILTER (WHERE status='running' AND lease_expires_at<=now()) AS expired
FROM design_model_jobs WHERE status IN ('pending','queued','running');

SELECT model_type, count(*) AS finished,
       round(100 * avg((status='succeeded')::int),2) AS success_pct,
       round(100 * avg(coalesce(error_code IN ('FS62_RENDER_TIMEOUT','FS62_RENDER_CAPACITY_TIMEOUT'),false)::int),2) AS timeout_pct,
       sum(greatest(0,attempt_count-1)) AS retries
FROM design_model_jobs WHERE completed_at>=now()-interval '24 hours' GROUP BY model_type;

WITH durations AS (
  SELECT renderer, outcome, extract(epoch FROM started_at-queued_at) AS wait_s,
         extract(epoch FROM finished_at-started_at) AS run_s
  FROM design_model_job_attempts WHERE started_at>=now()-interval '24 hours'
)
SELECT renderer, count(*) FILTER (WHERE outcome='busy') AS capacity_deferrals,
       round(avg(wait_s),2) AS avg_queue_s,
       round((percentile_cont(0.95) WITHIN GROUP (ORDER BY wait_s))::numeric,2) AS p95_queue_s,
       round(avg(run_s) FILTER (WHERE outcome='succeeded'),2) AS avg_success_s,
       round((percentile_cont(0.95) WITHIN GROUP (ORDER BY run_s) FILTER (WHERE outcome='succeeded'))::numeric,2) AS p95_success_s
FROM durations GROUP BY renderer;

SELECT outcome, error_code, count(*) FROM design_model_job_attempts
WHERE started_at>=now()-interval '24 hours' AND error_code IS NOT NULL
GROUP BY outcome,error_code ORDER BY count(*) DESC;
