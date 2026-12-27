-- Keep the exact pre-migration payload until a separate verification pass succeeds.
CREATE TABLE design_asset_backfills (
  design_id uuid NOT NULL REFERENCES design_records(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  original_draft jsonb NOT NULL,
  migrated_draft jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (design_id, revision)
);

-- Only retired immutable keys may be deleted from storage. Keep failed deletes retryable.
CREATE TABLE design_asset_deletions (
  asset_id uuid PRIMARY KEY,
  object_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
