-- Keep saved revisions, artifacts and all historical foreign keys intact.
ALTER TABLE design_records
  ADD COLUMN archived boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT design_archive_saved_only CHECK (NOT archived OR status='saved');
