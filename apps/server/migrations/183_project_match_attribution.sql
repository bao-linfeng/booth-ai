-- 每条标准询价保留建项时核验的来源。早期项目无此行，不推断成直接询价。
CREATE TABLE project_match_attribution (
  project_id uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  scheme_code text NOT NULL,
  match_id uuid REFERENCES match_records(id) ON DELETE RESTRICT,
  has_reference boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  recorded_at timestamptz,
  CHECK (match_id IS NULL OR has_reference)
);
CREATE INDEX project_match_source_idx ON project_match_attribution(match_id, scheme_code) WHERE match_id IS NOT NULL;
CREATE INDEX project_match_pending_idx ON project_match_attribution(created_at, project_id)
  WHERE match_id IS NOT NULL AND recorded_at IS NULL;
CREATE INDEX project_first_won_idx ON project_events(project_id, created_at)
  WHERE kind='follow-up' AND payload->>'status'='won' AND payload->>'fromStatus' IS DISTINCT FROM 'won';
