-- 只在新转正任务完整交付时登记批次。原文件版本和渲染参数不可由资产编辑接口修改。
CREATE TABLE scheme_render_batches (
  scheme_id uuid PRIMARY KEY REFERENCES schemes(id) ON DELETE CASCADE,
  design_id uuid NOT NULL,
  design_revision integer NOT NULL CHECK (design_revision > 0),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'object'),
  generated_versions jsonb NOT NULL CHECK (jsonb_typeof(generated_versions) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE scheme_render_reviews (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scheme_id uuid NOT NULL REFERENCES scheme_render_batches(scheme_id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES scheme_assets(id) ON DELETE CASCADE,
  asset_revision integer NOT NULL,
  version_id uuid NOT NULL REFERENCES asset_versions(id) ON DELETE CASCADE,
  rendering_version_id uuid REFERENCES asset_versions(id) ON DELETE CASCADE,
  decision text NOT NULL CHECK (decision IN ('pass', 'reject')),
  notes text,
  admin_id uuid NOT NULL REFERENCES admins(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (decision <> 'reject' OR nullif(btrim(notes), '') IS NOT NULL)
);
CREATE INDEX scheme_render_review_latest ON scheme_render_reviews (scheme_id, asset_id, id DESC);

-- 仅最后一次复核且当前文件、视向、配对和效果图版本一致时有效。
CREATE VIEW scheme_current_render_reviews AS
SELECT b.scheme_id, a.id AS asset_id, a.type, a.revision AS asset_revision,
       av.id AS version_id, rv.id AS rendering_version_id, a.metadata->'viewCodes' AS views,
       b.generated_versions ? av.id::text AS generated,
       (b.manifest->'files'->(b.generated_versions->>av.id::text)->>'coverage')::float8 AS coverage,
       a.type = 'drawing' OR (rv.id IS NOT NULL AND r.sort_order=a.sort_order
         AND av.width_px=rv.width_px AND av.height_px=rv.height_px
         AND (NOT (b.generated_versions ? av.id::text AND b.generated_versions ? rv.id::text)
              OR replace(b.generated_versions->>av.id::text, '-mask.png', '.png') = b.generated_versions->>rv.id::text)) AS paired,
       latest.admin_id, latest.notes, latest.decision, latest.created_at
FROM scheme_render_batches b
JOIN scheme_baseline_assets a ON a.scheme_id=b.scheme_id AND a.is_active AND a.type IN ('mask','drawing')
JOIN LATERAL (
  SELECT id,width_px,height_px FROM asset_versions WHERE asset_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1
) av ON true
LEFT JOIN scheme_baseline_assets r ON a.type='mask' AND r.id=a.related_asset_id AND r.scheme_id=b.scheme_id
  AND r.type='rendering' AND r.is_active
LEFT JOIN LATERAL (
  SELECT id,width_px,height_px FROM asset_versions WHERE asset_id=r.id ORDER BY created_at DESC,id DESC LIMIT 1
) rv ON true
LEFT JOIN LATERAL (
  SELECT * FROM scheme_render_reviews WHERE scheme_id=b.scheme_id AND asset_id=a.id ORDER BY id DESC LIMIT 1
) latest ON latest.asset_revision=a.revision AND latest.version_id=av.id
  AND latest.rendering_version_id IS NOT DISTINCT FROM rv.id;

-- 自动底稿必须覆盖三视向，手工整套替换后允许使用单份经复核的正式图纸。
CREATE VIEW scheme_render_review_status AS
SELECT scheme_id,
       bool_or(decision IS DISTINCT FROM 'pass') OR
       (bool_or(generated AND type='drawing') AND NOT (
         coalesce(bool_or(views ? 'top') FILTER (WHERE type='drawing'), false) AND
         coalesce(bool_or(views ? 'front') FILTER (WHERE type='drawing'), false) AND
         coalesce(bool_or(views ? 'left') FILTER (WHERE type='drawing'), false)
       )) AS pending,
       max(created_at) AS reviewed_at
FROM scheme_current_render_reviews
GROUP BY scheme_id;
