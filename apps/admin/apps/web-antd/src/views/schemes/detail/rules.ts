import type { SchemeListRow, SchemeOptionsResult } from '#/api/core/schemes';

const rawRules = [
  ['DIMENSION_INCOMPLETE', '长宽高为正整数，面积与长宽一致', 'basic'],
  ['OPENING_COUNT_INVALID', '开口面数为 1～4', 'basic'],
  ['PRODUCT_SYSTEM_UNMAPPED', '产品体系有效', 'basic'],
  ['INVALID_TAGS', '所选标签均有效', 'basic'],
  ['RENDERING_COUNT', '效果图恰好 3 张', 'assets'],
  ['MASK_COUNT', '蒙版恰好 3 张', 'assets'],
  [
    'RENDERING_MASK_MISMATCH',
    '视角一一配对、排序和像素尺寸一致、格式有效，效果图排序和文件不重复',
    'assets',
  ],
  ['MISSING_MODEL', '至少 1 个模型', 'assets'],
  ['MISSING_DRAWING', '至少 1 个报馆图', 'assets'],
  [
    'RENDER_REVIEW_REQUIRED',
    '自动补图须逐图复核，使用底稿时需包含正视图、左视图和俯视图',
    'assets',
  ],
  ['MISSING_ARTWORK', '至少 1 个平面素材', 'assets'],
  ['MISSING_CHECKLIST', '至少 1 个清单文件', 'checklist'],
  ['ASSET_NOT_READY', '文件对象及大小有效', 'assets'],
  ['BOM_NOT_VERIFIED', '结构化清单核验通过', 'checklist'],
  ['VERIFICATION_FAILED', '方案核验未失败', 'basic'],
  ['NO_OVERALL_REVIEW', '当前修订最近一次整体审核通过', 'publish'],
  [
    'ASSETS_CHANGED_AFTER_REVIEW',
    '审核后资源未发生使审核失效的变更',
    'publish',
  ],
] as Array<[string, string, string]>;
export const rules = rawRules.map(([code, title, tab]) => ({
  code,
  title,
  tab,
}));

export function spec(s: SchemeListRow, options: SchemeOptionsResult) {
  return [
    options.product_system?.find((o) => o.id === s.productSystemId)?.label ??
      '产品体系待确认',
    `${[s.lengthMm, s.widthMm, s.heightMm]
      .map((v) => v ?? '—')
      .join(' × ')} mm`,
    `${s.areaM2 ?? '—'} m²`,
    `${s.openingCount ?? '—'} 面开口`,
  ].join(' · ');
}
export function blocked(s: SchemeListRow) {
  return rules.filter((r) => s.blockers?.includes(r.code));
}

export function resultFor(code: string, blockers: string[]) {
  if (blockers.includes(code)) return '未通过';
  if (
    code === 'RENDERING_MASK_MISMATCH' &&
    (blockers.includes('MASK_COUNT') || blockers.includes('RENDERING_COUNT'))
  )
    return '待补齐图片';
  if (
    code === 'ASSETS_CHANGED_AFTER_REVIEW' &&
    blockers.includes('NO_OVERALL_REVIEW')
  )
    return '待审核';
  if (
    code === 'ASSET_NOT_READY' &&
    blockers.some((b) => b.startsWith('MISSING_') || b.endsWith('_COUNT'))
  )
    return '待补齐资源';
  return '通过';
}
