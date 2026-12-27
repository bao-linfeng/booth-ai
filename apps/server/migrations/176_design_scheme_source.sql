-- Keep the original code and revisions even if the public scheme is later changed or removed.
ALTER TABLE design_records
  ADD COLUMN source_scheme_code text CHECK (btrim(source_scheme_code) <> ''),
  ADD COLUMN source_scheme_revision integer CHECK (source_scheme_revision > 0),
  ADD COLUMN source_template_revision integer CHECK (source_template_revision > 0),
  ADD CONSTRAINT design_records_scheme_source_complete CHECK (
    num_nonnulls(source_scheme_code, source_scheme_revision, source_template_revision) IN (0, 3)
  );
