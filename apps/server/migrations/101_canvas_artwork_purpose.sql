-- 新增 canvas_artwork 用途到 ai_model_assignments 和 prompt_templates
ALTER TABLE ai_model_assignments DROP CONSTRAINT ai_model_assignments_purpose_check;
ALTER TABLE ai_model_assignments ADD CONSTRAINT ai_model_assignments_purpose_check
  CHECK (purpose IN ('selection_parse', 'theme', 'artwork', 'booth_concept', 'booth_plan', 'cs_translation', 'canvas_artwork'));

ALTER TABLE ai_model_assignments DROP CONSTRAINT ai_model_assignments_check;
ALTER TABLE ai_model_assignments ADD CONSTRAINT ai_model_assignments_check
  CHECK ((purpose IN ('selection_parse', 'booth_plan', 'cs_translation')) = (unit_credits IS NULL));

ALTER TABLE prompt_templates DROP CONSTRAINT prompt_templates_purpose_check;
ALTER TABLE prompt_templates ADD CONSTRAINT prompt_templates_purpose_check
  CHECK (purpose IN ('filter', 'theme', 'artwork', 'booth_concept', 'booth_plan', 'canvas_artwork'));
