ALTER TABLE selection_attempts RENAME TO match_attempts;
ALTER TABLE selection_parses RENAME TO match_requirement_parses;
ALTER TABLE selection_searches RENAME TO match_records;
ALTER TABLE theme_jobs RENAME COLUMN search_id TO match_id;
