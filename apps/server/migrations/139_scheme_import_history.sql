ALTER TABLE scheme_imports ADD COLUMN written_codes text[];
CREATE INDEX scheme_imports_created_at_idx ON scheme_imports(created_at DESC, id DESC);
-- Old previews lack the notes and publication snapshot required for safe overwrite.
UPDATE scheme_imports SET status='expired' WHERE status='pending';
ALTER TABLE scheme_imports ADD COLUMN retry_of uuid REFERENCES scheme_imports(id);
CREATE INDEX scheme_imports_retry_idx ON scheme_imports(retry_of) WHERE status='committed';
