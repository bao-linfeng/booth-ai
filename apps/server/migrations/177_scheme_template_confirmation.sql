-- Promotion creates the template alongside revision 1. Later scheme edits require explicit confirmation.
ALTER TABLE scheme_design_templates
  ADD COLUMN confirmed_scheme_revision integer NOT NULL DEFAULT 1 CHECK (confirmed_scheme_revision > 0);
