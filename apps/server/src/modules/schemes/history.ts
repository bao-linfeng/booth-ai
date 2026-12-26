import type pg from 'pg';
import type { SummaryAccess } from './list.js';

interface Event {
  action: string;
  adminId: string | null;
  createdAt: Date;
  revision: number | null;
  bomRevision: number | null;
  reason: string | null;
  assetType: string | null;
  offline: boolean;
}

const labels: Record<string, string> = {
  'scheme.archive': '归档',
  'scheme.restore': '恢复草稿',
  'scheme.copy': '复制为草稿',
  'scheme.create': '新建方案',
  'scheme.update': '修改基础信息',
  'scheme.publish': '发布',
  'scheme.unpublish': '主动下架',
  'asset.create': '新建',
  'asset.upload': '上传',
  'asset.replace': '替换',
  'asset.update': '修改',
  'asset.delete': '删除',
  'bom.offline': '清单变更自动下线',
  'bom.import': '导入清单',
  'bom.items': '编辑清单',
  'bom.verification': '清单核验',
  'bom.delete': '删除清单',
  'bom.unit_rules': '修改清单单位规则',
  'bom.model_invalidated': '模型变更使清单失效',
};
const types: Record<string, string> = {
  rendering: '效果图',
  mask: '蒙版',
  model: '模型',
  drawing: '报馆图',
  artwork: '平面素材',
  checklist: '清单文件',
};

export async function schemeHistory(pool: pg.Pool, code: string, access: SummaryAccess) {
  const result = await pool.query<Event>(
    `
 WITH target AS (SELECT * FROM schemes WHERE code=$1)
 SELECT l.action,l.admin_id AS "adminId",l.created_at AS "createdAt",(detail->>'revision')::int AS revision,
 (detail->>'bomRevision')::int AS "bomRevision",detail->>'reason' AS reason,detail->>'assetType' AS "assetType",
 (detail->>'autoUnpublished')::boolean AS offline
 FROM target s JOIN admin_audit_logs l ON l.target_type='scheme' AND l.target_id=s.code AND l.created_at>=s.created_at
 WHERE l.action=ANY($2::text[]) AND (l.action NOT LIKE 'asset.%' OR detail->>'assetType'=ANY($3::text[]))
 AND (l.action NOT LIKE 'bom.%' OR $4)
 UNION ALL
 SELECT 'bom.'||l.action,l.admin_id,l.created_at,(l.summary->>'schemeRevision')::int,l.after_revision,l.change_reason,NULL,false
 FROM target s JOIN scheme_boms b ON b.scheme_id=s.id JOIN scheme_bom_change_logs l ON l.bom_id=b.id WHERE $4
 UNION ALL
 SELECT (CASE WHEN phase='overall' THEN '整体审核' ELSE '资源核验' END)||(CASE WHEN decision='pass' THEN '通过' ELSE '驳回' END),
 r.admin_id,r.created_at,r.scheme_revision,NULL,CASE WHEN $6 THEN r.notes END,NULL,false
 FROM target s JOIN scheme_reviews r ON s.id=r.scheme_id WHERE $5
 ORDER BY "createdAt" DESC,action`,
    [code, Object.keys(labels), access.assets, access.bom, access.readiness, access.reviewNotes],
  );
  return result.rows.map(({ createdAt, action, assetType, offline, ...rest }) => ({
    ...rest,
    createdAt: createdAt.toISOString(),
    action: (labels[action] ?? action) + (assetType ? (types[assetType] ?? '资源') : '') + (offline ? '（自动下线）' : ''),
  }));
}
