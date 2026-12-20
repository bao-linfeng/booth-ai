-- The legacy table only exists in some installations. Preserve it for audit.
DO $$
DECLARE mapping record;
BEGIN
  IF to_regclass(format('%I.canvas_artwork_templates', current_schema())) IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM canvas_artwork_templates a LEFT JOIN canvas_templates c USING (key)
    WHERE c.id IS NULL OR (a.name,a.description,a.paper,a.ink,a.accent,a.marks,a.sort_order,a.enabled)
      IS DISTINCT FROM (c.name,c.description,c.paper,c.ink,c.accent,c.marks,c.sort_order,c.enabled)) THEN
    RAISE EXCEPTION 'Reconcile unmatched or conflicting canvas template keys before migration';
  END IF;
  IF EXISTS (SELECT FROM pg_constraint WHERE confrelid = 'canvas_artwork_templates'::regclass) THEN
    RAISE EXCEPTION 'Review legacy canvas template foreign keys before migration';
  END IF;
  FOR mapping IN SELECT a.id AS old_id, c.id AS new_id FROM canvas_artwork_templates a
    JOIN canvas_templates c USING (key) WHERE a.id <> c.id LOOP
    IF EXISTS (SELECT FROM canvas_templates WHERE id = mapping.old_id) THEN
      RAISE EXCEPTION 'Ambiguous legacy canvas template id';
    END IF;
    UPDATE fs62_bom_designs SET draft = replace(draft::text, to_json(mapping.old_id)::text, to_json(mapping.new_id)::text)::jsonb
      WHERE draft::text LIKE '%' || mapping.old_id || '%';
  END LOOP;
END $$;
