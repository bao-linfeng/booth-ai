import { describe, expect, it } from 'vitest';

import {
  assetItems,
  progressTab,
  resourceTab,
  searchParams,
} from '../progress';

describe('方案库列表', () => {
  it('按本地日期构造包含收尾日的区间，保留 false 和多选，排除空筛选', () => {
    expect(
      searchParams({
        canPublish: false,
        zoneIds: ['a', 'b'],
        featureIds: [],
        name: '',
        updatedRange: ['2026-12-24', '2026-12-26'],
      }),
    ).toEqual({
      canPublish: false,
      zoneIds: ['a', 'b'],
      updatedFrom: new Date(2026, 11, 24).toISOString(),
      updatedTo: new Date(2026, 11, 26, 23, 59, 59, 999).toISOString(),
    });
  });
  it('只展示可见类型，数量齐全也可显示配对异常', () => {
    const items = assetItems({
      assetCounts: { rendering: 3, mask: 3, drawing: 0, model: 2 },
      blockers: ['RENDERING_MASK_MISMATCH'],
    });
    expect(items.map(({ type, issue }) => [type, issue])).toEqual([
      ['rendering', '配对异常'],
      ['mask', '配对异常'],
      ['model', ''],
      ['drawing', '缺少'],
    ]);
    expect(assetItems({ assetCounts: null, blockers: null })).toEqual([]);
  });
  it('缺项跳转到有权限的页签', () => {
    expect(resourceTab('model', false)).toBe('model');
    expect(resourceTab('checklist', false)).toBe('assets');
    expect(progressTab('verify', false, false)).toBe('publish');
    expect(progressTab('import', true, false)).toBe('checklist');
    expect(progressTab('resources', false, true)).toBe('assets');
    expect(progressTab('info', false, false)).toBe('basic');
  });
});
