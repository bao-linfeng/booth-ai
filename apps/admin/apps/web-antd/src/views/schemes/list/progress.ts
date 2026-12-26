import type {
  SchemeAssetCounts,
  SchemeListParams,
  SchemeListRow,
  SchemeProgress,
  SchemeQuickFilter,
} from '#/api/core/schemes';

import dayjs from 'dayjs';

export const progressLabels: Record<SchemeProgress, string> = {
  info: '待完善信息',
  resources: '待补充资源',
  import: '待导入清单',
  verify: '待核验清单',
  exception: '待处理异常',
  rejected: '审核驳回',
  review: '待整体审核',
  ready: '待发布',
  published: '已发布',
  unpublished: '已下架',
  abnormal: '发布异常',
};
export const quickLabels: Record<SchemeQuickFilter, string> = {
  all: '全部',
  draft: '草稿',
  resources: '待补资源',
  verify: '待核验',
  review: '待审核',
  rejected: '已驳回',
  ready: '待发布',
  published: '已发布',
};
export const bomLabels = {
  missing: '未导入',
  pending_verification: '待核验',
  verified: '已核验',
  rejected: '已驳回',
};
export const assetLabels = {
  rendering: '效果图',
  mask: '蒙版',
  model: '模型',
  drawing: '报馆图',
  artwork: '平面素材',
  checklist: '清单',
};
export type Resource = keyof SchemeAssetCounts;
export const resources = Object.keys(assetLabels) as Resource[];
export const readCode = (type: Resource) => `assets-${type}s.read`;
export function resourceTab(type: Resource, canBom: boolean) {
  if (type === 'model') return 'model';
  return type === 'checklist' && canBom ? 'checklist' : 'assets';
}
export function progressTab(
  status: SchemeProgress,
  canBom: boolean,
  canAssets: boolean,
) {
  if (status === 'info') return 'basic';
  if (status === 'resources' && canAssets) return 'assets';
  if ((status === 'import' || status === 'verify') && canBom)
    return 'checklist';
  return 'publish';
}
export function assetItems(
  row: Pick<SchemeListRow, 'assetCounts' | 'blockers'>,
) {
  return resources.flatMap((type) => {
    const count = row.assetCounts?.[type];
    if (count === undefined) return [];
    const image = type === 'rendering' || type === 'mask';
    const target = image ? 3 : 1;
    const mismatch = image && row.blockers?.includes('RENDERING_MASK_MISMATCH');
    let issue = '';
    if (count < target) issue = '缺少';
    else if (image && count > target) issue = '数量异常';
    else if (mismatch) issue = '配对异常';
    const label = assetLabels[type];
    return [
      {
        type,
        count,
        label,
        issue,
        target,
        description: `${label} ${count} / ${target} · ${issue || '数量达标'}`,
      },
    ];
  });
}

export interface SchemeSearch extends SchemeListParams {
  createdRange?: [string, string];
  updatedRange?: [string, string];
}
export interface ListState {
  page: number;
  pageSize: number;
  quickFilter: SchemeQuickFilter;
  filters: SchemeSearch;
}
export function searchParams(filters: SchemeSearch): SchemeListParams {
  const { createdRange, updatedRange, ...params } = filters;
  for (const [prefix, range] of [
    ['created', createdRange],
    ['updated', updatedRange],
  ] as const) {
    if (range?.[0])
      params[`${prefix}From`] = dayjs(range[0]).startOf('day').toISOString();
    if (range?.[1])
      params[`${prefix}To`] = dayjs(range[1]).endOf('day').toISOString();
  }
  return Object.fromEntries(
    Object.entries(params).filter(
      ([, value]) =>
        value !== null &&
        value !== undefined &&
        value !== '' &&
        (!Array.isArray(value) || value.length > 0),
    ),
  );
}
