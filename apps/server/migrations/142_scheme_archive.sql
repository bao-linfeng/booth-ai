ALTER TABLE schemes ADD COLUMN archived boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT archived_scheme_offline CHECK (NOT archived OR publish_status <> 'published');
