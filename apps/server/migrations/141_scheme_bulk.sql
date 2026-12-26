CREATE TABLE scheme_bulk_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES admins(id),
  action text NOT NULL CHECK (action IN ('publish','unpublish','tags')),
  field text,
  preview jsonb NOT NULL,
  reason text,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  committed_at timestamptz
);
CREATE INDEX scheme_bulk_admin_history ON scheme_bulk_batches (admin_id, committed_at DESC)
  WHERE committed_at IS NOT NULL;
