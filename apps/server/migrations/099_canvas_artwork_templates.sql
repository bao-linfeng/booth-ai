CREATE TABLE canvas_templates (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key          text NOT NULL UNIQUE CHECK (key ~ '^[a-z][a-z0-9_-]*$'),
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  description  text NOT NULL DEFAULT '' CHECK (char_length(description) <= 120),
  paper        text NOT NULL CHECK (paper ~ '^#[0-9a-fA-F]{6}$'),
  ink          text NOT NULL CHECK (ink ~ '^#[0-9a-fA-F]{6}$'),
  accent       text NOT NULL CHECK (accent ~ '^#[0-9a-fA-F]{6}$'),
  marks        text NOT NULL CHECK (marks ~ '^#[0-9a-fA-F]{6}$'),
  sort_order   integer NOT NULL DEFAULT 0,
  enabled      boolean NOT NULL DEFAULT true,
  revision     integer NOT NULL DEFAULT 1,
  created_by   uuid REFERENCES admins(id),
  updated_by   uuid REFERENCES admins(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX canvas_templates_enabled_idx ON canvas_templates (enabled);
CREATE INDEX canvas_templates_sort_idx ON canvas_templates (sort_order, id);

INSERT INTO canvas_templates (key, name, description, paper, ink, accent, marks, sort_order) VALUES
  ('coast',    '极简杂志', '留白 · 细线',    '#F3F0E7', '#102D37', '#72C6AF', '#62938F', 1),
  ('launch',   '大字撞色', '粗体 · 几何色块', '#F1F3FD', '#172785', '#FF684E', '#718CFF', 2),
  ('collage',  '复古拼贴', '纸张 · 网点',    '#EDE0C7', '#3D262C', '#C44E39', '#806047', 3),
  ('gradient', '霓虹渐变', '光晕 · 层次',    '#F0F1FF', '#111732', '#8470FD', '#5F6FDF', 4);
