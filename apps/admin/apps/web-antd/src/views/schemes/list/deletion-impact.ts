import type { SchemeDeletionImpact } from '#/api/core/schemes';

const relations = {
  assets: '资源',
  uploads: '上传记录',
  boms: '物料清单',
  bomImports: '清单导入记录',
  reviews: '审核记录',
  children: '子方案',
  projects: '项目',
  generationJobs: '生成任务',
  matches: '匹配记录',
  conversations: '客服会话',
} as const;

export function describeDeletionImpact(impact: SchemeDeletionImpact) {
  const reasons = Object.entries(relations).flatMap(([key, label]) => {
    const count = impact[key as keyof typeof relations];
    return count > 0 ? [`${label} ${count} 条`] : [];
  });
  if (impact.published) reasons.unshift('当前已发布');
  else if (impact.previouslyPublished) reasons.unshift('有发布历史');
  return [...reasons, '仅允许删除无发布历史且无关联记录的草稿'].join('。');
}
