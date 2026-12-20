ALTER TABLE projects DROP CONSTRAINT projects_source_type_check;
UPDATE projects SET source_type = 'custom_request' WHERE source_type = 'manual_request';
ALTER TABLE projects ADD CONSTRAINT projects_source_type_check CHECK (source_type IN ('quote_request','custom_request'));

UPDATE cs_conversation_contexts SET snapshot = jsonb_set(snapshot, '{sourceType}', '"custom_request"')
WHERE kind = 'project' AND snapshot->>'sourceType' = 'manual_request';
