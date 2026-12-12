ALTER TABLE prompt_templates DROP CONSTRAINT prompt_templates_purpose_check;
ALTER TABLE prompt_templates ADD CONSTRAINT prompt_templates_purpose_check
  CHECK (purpose IN ('filter', 'theme', 'artwork', 'booth_concept'));

ALTER TABLE booth_concept_jobs ADD COLUMN prompt_body text;

INSERT INTO prompt_templates (purpose, body, variables, enabled)
VALUES (
  'booth_concept',
  E'Single realistic {{area}} m² exhibition booth inside an indoor convention hall, {{width}} m frontage × {{depth}} m depth, maximum height {{height}} m. Trade show floor, full booth and carpet boundary in a three-quarter front view. Physical modular straight-frame fabric walls, buildable low fixtures, visible aisles; no suspended rig or multi-storey elements.\nClient display preferences: {{description}}\n{{directionDescription}} {{directionLabel}}. Match relevant visual cues from the attached reference image when provided. Show only an indoor trade show booth, no collage. Create a buildable concept with clear structure, realistic materials, welcoming lighting and a wide 16:9 camera view. No text, no logos, no watermark. Make this direction visually distinct from typical exhibition booths.',
  ARRAY['area', 'width', 'depth', 'height', 'description', 'directionDescription', 'directionLabel'],
  true
)
ON CONFLICT DO NOTHING;

CREATE TABLE booth_concept_handoffs (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES booth_concept_jobs(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES booth_concept_assets(id) ON DELETE CASCADE,
  width numeric(8,3) NOT NULL CHECK (width BETWEEN 0.992 AND 24),
  depth numeric(8,3) NOT NULL CHECK (depth BETWEEN 0.992 AND 24),
  height numeric(8,3) NOT NULL CHECK (height BETWEEN 0.511 AND 6),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booth_concept_handoffs_expiry_idx ON booth_concept_handoffs(expires_at) WHERE used_at IS NULL;
