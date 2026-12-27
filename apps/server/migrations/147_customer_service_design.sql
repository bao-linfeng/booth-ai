ALTER TABLE cs_conversation_contexts
  DROP CONSTRAINT cs_conversation_contexts_kind_check,
  DROP CONSTRAINT cs_conversation_contexts_entry_point_check,
  ADD COLUMN design_id uuid REFERENCES design_records(id) ON DELETE RESTRICT,
  ADD CHECK (kind IN ('scheme','project','design')),
  ADD CHECK (entry_point IN ('scheme_detail','quote_receipt','my_project','floating','design_editor','design_history')),
  ADD CHECK ((kind='design') = (design_id IS NOT NULL));

CREATE INDEX cs_conversation_contexts_design_idx ON cs_conversation_contexts(design_id) WHERE design_id IS NOT NULL;
