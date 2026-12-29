import type { LocationQuery } from 'vue-router';

import type { MatchGroup, MatchStatistics } from '#/api/core/match/records';

export function recommendedCodes(snapshot: Record<string, unknown>[]) {
  return snapshot
    .map((item) => item.code)
    .filter((code): code is string => typeof code === 'string' && !!code)
    .join('、');
}

export const dimensionLabels: Record<string, string> = {
  size: '尺寸',
  area: '面积',
  openingCount: '开口面数',
  productSystem: '产品体系',
  style: '风格',
  industry: '行业',
  budget: '预算',
  zone: '功能分区',
  reason: '排除原因',
};
export const reasonLabels: Record<string, string> = {
  unknown: '未知',
  uncovered: '条件无覆盖',
  invalidTags: '标签失效',
  incompleteAssets: '资源不完整',
  unverifiedChecklist: '清单未核验',
  invalidData: '基础数据异常',
};
const VALID_STATUSES = new Set(['matched', 'needs_clarification', 'no_match']);

function computeStatus(
  gap: undefined | { dimension: string; value: string; label: string },
  status: unknown,
): string | undefined {
  if (gap) return 'no_match';
  if (typeof status === 'string' && VALID_STATUSES.has(status)) return status;
  return undefined;
}

export function readDrilldown(query: LocationQuery) {
  const { from, to, schemeCode, status, gapDimension, gapValue, gapLabel } =
    query;
  const gap =
    typeof gapDimension === 'string' &&
    ['openingCount', 'productSystem', 'reason', 'size', 'style'].includes(
      gapDimension,
    ) &&
    typeof gapValue === 'string'
      ? {
          dimension: gapDimension,
          value: gapValue,
          label: typeof gapLabel === 'string' ? gapLabel : gapValue,
        }
      : undefined;
  return {
    gap,
    filters: {
      range:
        typeof from === 'string' && typeof to === 'string'
          ? [from, to]
          : undefined,
      schemeCode: typeof schemeCode === 'string' ? schemeCode : undefined,
      status: computeStatus(gap, status),
    },
  };
}
export function gapQuery(group: MatchGroup) {
  return {
    status: 'no_match',
    gapDimension: group.dimension,
    gapValue: group.value,
    gapLabel: group.label,
  };
}
export function metric(value: null | number, rate = false) {
  if (value === null) return '—';
  return rate ? `${value.toFixed(2)}%` : String(value);
}

export function hitRates({
  filteredSearches,
  filteredMatches,
  directMatches,
}: Pick<
  MatchStatistics['overview'],
  'directMatches' | 'filteredMatches' | 'filteredSearches'
>) {
  const rate = (count: number) =>
    filteredSearches ? (count / filteredSearches) * 100 : null;
  return { filtered: rate(filteredMatches), direct: rate(directMatches) };
}
