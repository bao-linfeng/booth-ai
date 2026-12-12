-- canvas_artwork: FS62 Studio AI 画面背景生成
-- 独立于 artwork_jobs（后者绑定方案四向图），此处不绑定 scheme

CREATE TABLE canvas_artwork_jobs (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_key         uuid        NOT NULL UNIQUE,
  request_hash        text        NOT NULL,
  status              text        NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','queued','running','settling','succeeded','partially_succeeded','failed')),
  delivery_status     text        NOT NULL DEFAULT 'pending'
                        CHECK (delivery_status IN ('pending','incomplete','ready')),
  unit_credits        integer     CHECK (unit_credits IS NULL OR unit_credits > 0),
  requested_count     integer     NOT NULL DEFAULT 4 CHECK (requested_count = 4),
  usable_count        integer     NOT NULL DEFAULT 0 CHECK (usable_count BETWEEN 0 AND 4),
  generation_snapshot jsonb,
  phase               text,
  phase_started_at    timestamptz,
  lease_token         uuid,
  lease_until         timestamptz,
  execution_deadline  timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  completed_at        timestamptz,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  request_id          text
);
CREATE INDEX canvas_artwork_jobs_user_created_idx ON canvas_artwork_jobs(user_id, created_at DESC);

CREATE TABLE canvas_artwork_job_directions (
  job_id              uuid    NOT NULL REFERENCES canvas_artwork_jobs(id) ON DELETE CASCADE,
  direction           text    NOT NULL CHECK (direction IN ('front','back','left','right')),
  status              text    NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','submitting','generated','succeeded','failed')),
  generated_url       text,
  reason              text,
  provider_request_id text,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, direction)
);

CREATE TABLE canvas_artwork_job_results (
  job_id            uuid    NOT NULL REFERENCES canvas_artwork_jobs(id) ON DELETE CASCADE,
  direction         text    NOT NULL CHECK (direction IN ('front','back','left','right')),
  ordinal           integer NOT NULL CHECK (ordinal BETWEEN 1 AND 4),
  object_key        text    NOT NULL,
  original_filename text    NOT NULL,
  mime_type         text    NOT NULL,
  byte_size         bigint  NOT NULL CHECK (byte_size > 0),
  checksum          text    NOT NULL,
  width_px          integer NOT NULL CHECK (width_px > 0),
  height_px         integer NOT NULL CHECK (height_px > 0),
  renditions        jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, direction)
);

CREATE TABLE canvas_artwork_job_outbox (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id      uuid        NOT NULL UNIQUE REFERENCES canvas_artwork_jobs(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  picked_at   timestamptz
);
CREATE INDEX canvas_artwork_job_outbox_pending_idx
  ON canvas_artwork_job_outbox(created_at) WHERE picked_at IS NULL;

-- 积分账本关联
ALTER TABLE credit_reservations
  ADD COLUMN canvas_artwork_job_id uuid UNIQUE
    REFERENCES canvas_artwork_jobs(id) ON DELETE RESTRICT;
ALTER TABLE credit_reservations DROP CONSTRAINT credit_reservations_one_job;
ALTER TABLE credit_reservations ADD CONSTRAINT credit_reservations_one_job
  CHECK (num_nonnulls(theme_job_id, artwork_job_id, booth_concept_job_id, canvas_artwork_job_id) = 1);

ALTER TABLE credit_transactions
  ADD COLUMN canvas_artwork_job_id uuid
    REFERENCES canvas_artwork_jobs(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX credit_transactions_canvas_artwork_job_unique
  ON credit_transactions(canvas_artwork_job_id) WHERE canvas_artwork_job_id IS NOT NULL;

ALTER TABLE credit_transactions DROP CONSTRAINT credit_transactions_kind_check;
ALTER TABLE credit_transactions ADD CONSTRAINT credit_transactions_kind_check
  CHECK (kind IN ('sign_in','recharge','theme_consume','artwork_consume',
                  'booth_concept_consume','canvas_artwork_consume'));

-- 授予应用用户权限
GRANT SELECT, INSERT, UPDATE, DELETE ON canvas_artwork_jobs TO booth;
GRANT SELECT, INSERT, UPDATE, DELETE ON canvas_artwork_job_directions TO booth;
GRANT SELECT, INSERT, UPDATE, DELETE ON canvas_artwork_job_results TO booth;
GRANT SELECT, INSERT, UPDATE, DELETE ON canvas_artwork_job_outbox TO booth;
