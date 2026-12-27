-- An immutable object can be shared by a saved revision and multiple edit copies.
-- Access always follows a reference and the current owner/browser of its design.
CREATE TABLE design_assets (
  id uuid PRIMARY KEY,
  object_key text NOT NULL UNIQUE,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 6291456),
  checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE design_asset_refs (
  design_id uuid NOT NULL REFERENCES design_records(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  asset_id uuid NOT NULL REFERENCES design_assets(id) ON DELETE RESTRICT,
  staged boolean NOT NULL DEFAULT false,
  PRIMARY KEY (design_id, revision, asset_id)
);
CREATE INDEX design_asset_refs_by_asset ON design_asset_refs(asset_id);
