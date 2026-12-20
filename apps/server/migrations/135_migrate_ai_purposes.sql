-- AI purposes are independent of persisted queue kinds and credit transaction kinds.
ALTER TABLE ai_model_assignments
  DROP CONSTRAINT ai_model_assignments_purpose_check,
  DROP CONSTRAINT ai_model_assignments_check;
ALTER TABLE prompt_templates
  DROP CONSTRAINT prompt_templates_purpose_check,
  DROP CONSTRAINT prompt_templates_filter_scope_check;

UPDATE ai_model_assignments SET purpose = CASE purpose
  WHEN 'selection_parse' THEN 'match_parse'
  WHEN 'theme' THEN 'scheme_theme'
  WHEN 'artwork' THEN 'scheme_artwork'
  WHEN 'booth_concept' THEN 'design_concept'
  WHEN 'booth_plan' THEN 'design_layout'
  WHEN 'canvas_artwork' THEN 'design_background'
  ELSE purpose END
WHERE purpose <> 'cs_translation';

UPDATE prompt_templates SET purpose = CASE purpose
  WHEN 'filter' THEN 'match_parse'
  WHEN 'theme' THEN 'scheme_theme'
  WHEN 'artwork' THEN 'scheme_artwork'
  WHEN 'booth_concept' THEN 'design_concept'
  WHEN 'booth_plan' THEN 'design_layout'
  WHEN 'canvas_artwork' THEN 'design_background'
  ELSE purpose END;

ALTER TABLE ai_model_assignments
  ADD CONSTRAINT ai_model_assignments_purpose_check CHECK (
    purpose IN ('match_parse','scheme_theme','scheme_artwork','design_concept','design_layout','cs_translation','design_background')
  ),
  ADD CONSTRAINT ai_model_assignments_check CHECK (
    (purpose IN ('match_parse','design_layout','cs_translation')) = (unit_credits IS NULL)
  );
ALTER TABLE prompt_templates
  ADD CONSTRAINT prompt_templates_purpose_check CHECK (
    purpose IN ('match_parse','scheme_theme','scheme_artwork','design_concept','design_layout','design_background')
  ),
  ADD CONSTRAINT prompt_templates_match_parse_scope_check CHECK (
    purpose <> 'match_parse' OR (industry_id IS NULL AND style_id IS NULL)
  );
