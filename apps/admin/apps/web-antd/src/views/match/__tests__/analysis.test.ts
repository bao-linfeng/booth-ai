import { describe, expect, it } from 'vitest';

import {
  gapQuery,
  hitRates,
  metric,
  readDrilldown,
  recommendedCodes,
} from '../analysis';

describe('匹配运营分析', () => {
  it('按详情快照中的推荐顺序显示方案编号', () => {
    expect(recommendedCodes([{ code: 'B' }, {}, { code: 'A' }])).toBe('B、A');
    expect(recommendedCodes([])).toBe('');
  });
  it('零命中分析保留日期、维度和未知原因，限制状态', () => {
    const query = gapQuery({
      dimension: 'reason',
      value: 'unknown',
      label: '未知',
      count: 3,
    });
    expect(
      readDrilldown({
        ...query,
        status: 'matched',
        from: '2026-01-02',
        to: '2026-01-04',
      }),
    ).toEqual({
      filters: { range: ['2026-01-02', '2026-01-04'], status: 'no_match' },
      gap: { dimension: 'reason', value: 'unknown', label: '未知' },
    });
  });
  it('排行下钻保留方案编号，忽略未知维度和状态', () => {
    expect(
      readDrilldown({
        schemeCode: 'A-42',
        gapDimension: 'invalid',
        gapValue: '1',
        status: 'invalid',
      }),
    ).toEqual({ filters: { schemeCode: 'A-42' } });
  });
  it('有条件与直接命中率仅使用有条件请求为分母，纯随机时无数据', () => {
    expect(
      hitRates({ filteredSearches: 10, filteredMatches: 2, directMatches: 1 }),
    ).toEqual({ filtered: 20, direct: 10 });
    expect(
      hitRates({ filteredSearches: 0, filteredMatches: 0, directMatches: 0 }),
    ).toEqual({ filtered: null, direct: null });
    expect(
      hitRates({ filteredSearches: 10, filteredMatches: 0, directMatches: 0 }),
    ).toEqual({ filtered: 0, direct: 0 });
  });
  it('区分无数据与零值', () => {
    expect(metric(null, true)).toBe('—');
    expect(metric(0, true)).toBe('0.00%');
    expect(metric(0)).toBe('0');
    expect(metric(12.345, true)).toBe('12.35%');
  });
});
