-- The source revision belongs to the copy, so another browser cannot silently overwrite newer edits.
ALTER TABLE design_records
  ADD COLUMN source_revision integer CHECK (source_revision > 0),
  ADD COLUMN replaced_design_id uuid REFERENCES design_records(id) ON DELETE SET NULL;

-- Existing artifacts predate revision tracking and keep their original associations.
ALTER TABLE design_bom_versions ADD COLUMN design_revision integer CHECK (design_revision > 0);
ALTER TABLE design_model_jobs ADD COLUMN design_revision integer CHECK (design_revision > 0);
ALTER TABLE design_renderings ADD COLUMN design_revision integer CHECK (design_revision > 0);
