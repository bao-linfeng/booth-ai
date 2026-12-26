-- Run before migration 144 (on schema 143) and again after migration, before reopening writes.
-- New browser-created designs have request_id. Read it via JSON so this also runs on 143.
-- Report incomplete records separately for inspection. Never infer an editable draft from a task.
WITH legacy AS (
  SELECT id,
         CASE WHEN draft IS NOT NULL AND layout IS NOT NULL THEN 'complete'
              WHEN draft IS NULL AND layout IS NULL THEN 'placeholder'
              ELSE 'incomplete' END AS kind
  FROM design_records d
  WHERE to_jsonb(d)->>'request_id' IS NULL
)
SELECT kind, count(*)::int AS designs,
       sum((SELECT count(*) FROM design_bom_versions WHERE design_id = d.id))::int AS bom_versions,
       sum((SELECT count(*) FROM design_model_jobs WHERE design_id = d.id))::int AS model_jobs,
       sum((SELECT count(*) FROM design_renderings WHERE design_id = d.id))::int AS renderings
FROM legacy d
GROUP BY kind ORDER BY kind;
