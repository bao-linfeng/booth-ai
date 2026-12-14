UPDATE admin_roles
SET permission_codes = ARRAY(
  SELECT DISTINCT unnest(array_cat(permission_codes, ARRAY[
    'fixture-models.read',
    'fixture-models.create',
    'fixture-models.update',
    'fixture-models.upload-thumbnail',
    'fixture-models.upload-blend',
    'fixture-models.delete'
  ]::text[]))
  ORDER BY 1
), revision = revision + 1, updated_at = now()
WHERE name = 'ROLE_ADMIN'
  AND NOT ('fixture-models.read' = ANY(permission_codes));
