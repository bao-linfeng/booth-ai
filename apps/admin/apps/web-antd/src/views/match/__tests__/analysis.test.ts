import { describe, expect, it } from 'vitest';

import { gapQuery, metric, readDrilldown, recommendedCodes } from '../analysis';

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
  it('区分无数据与零值', () => {
    expect(metric(null, true)).toBe('—');
    expect(metric(0, true)).toBe('0.00%');
    expect(metric(0)).toBe('0');
    expect(metric(12.345, true)).toBe('12.35%');
  });
});
