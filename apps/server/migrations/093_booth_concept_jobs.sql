ALTER TABLE ai_model_assignments DROP CONSTRAINT ai_model_assignments_purpose_check;
ALTER TABLE ai_model_assignments ADD CONSTRAINT ai_model_assignments_purpose_check
  CHECK (purpose IN ('selection_parse', 'theme', 'artwork', 'booth_concept', 'cs_translation'));
ALTER TABLE ai_model_assignments DROP CONSTRAINT ai_model_assignments_check;
ALTER TABLE ai_model_assignments ADD CONSTRAINT ai_model_assignments_check
  CHECK ((purpose IN ('selection_parse', 'cs_translation')) = (unit_credits IS NULL));

CREATE TABLE booth_concept_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_key text NOT NULL CHECK (length(request_key) BETWEEN 1 AND 128),
  input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object'),
  status text NOT NULL CHECK (status IN ('done')) DEFAULT 'done',
  selected_round integer CHECK (selected_round BETWEEN 0 AND 1),
  selected_index integer CHECK (selected_index BETWEEN 0 AND 2),
  CHECK ((selected_round IS NULL) = (selected_index IS NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, request_key)
);
CREATE INDEX booth_concept_jobs_user_created_idx ON booth_concept_jobs(user_id, created_at DESC);

CREATE TABLE booth_concept_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  object_key text NOT NULL UNIQUE,
  filename text NOT NULL CHECK (length(filename) <= 255),
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 31457280),
  width_px integer NOT NULL CHECK (width_px > 0),
  height_px integer NOT NULL CHECK (height_px > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booth_concept_assets_user_idx ON booth_concept_assets(user_id, created_at DESC);
