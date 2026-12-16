UPDATE prompt_templates
SET
  body = btrim(regexp_replace(body, '\s*Match relevant visual cues from the attached reference image when provided\.', '', 'g')),
  revision = revision + 1,
  updated_at = now()
WHERE purpose = 'booth_concept'
  AND body LIKE '%Match relevant visual cues from the attached reference image when provided.%';
