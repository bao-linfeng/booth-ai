UPDATE admin_roles
SET permission_codes = ARRAY(
  SELECT DISTINCT unnest(array_cat(permission_codes, ARRAY[
    'fs62-renderer-assets.read',
    'fs62-renderer-assets.upload',
    'fs62-renderer-assets.delete'
  ]::text[]))
  ORDER BY 1
), revision = revision + 1, updated_at = now()
WHERE name = 'ROLE_ADMIN'
  AND NOT (permission_codes @> ARRAY[
    'fs62-renderer-assets.read',
    'fs62-renderer-assets.upload',
    'fs62-renderer-assets.delete'
  ]::text[]);
