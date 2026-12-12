-- 新增 canvas-templates 权限组，授予 ROLE_ADMIN
UPDATE admin_roles
SET permission_codes = ARRAY(
  SELECT DISTINCT unnest(array_cat(permission_codes, ARRAY[
    'canvas-templates.read',
    'canvas-templates.create',
    'canvas-templates.update',
    'canvas-templates.enable',
    'canvas-templates.disable'
  ]::text[]))
  ORDER BY 1
), revision = revision + 1, updated_at = now()
WHERE name = 'ROLE_ADMIN'
  AND NOT ('canvas-templates.read' = ANY(permission_codes));
