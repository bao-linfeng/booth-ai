import { describe, expect, it } from 'vitest';

import { materialRows, settingsRows } from './comparison';
import { labels } from './fs62/labels';
describe('物料计算规则版本对比', () => {
  it('汇总同物料用量并保留原始计算位置，区分规格与单位', () => {
    const item = {
      group: '立柱',
      name: '立柱',
      sku: 'W3094',
      spec: '2460',
      qty: 1,
      unit: '根',
      location: 'A',
    };
    const rows = materialRows(
      [item, { ...item, location: 'B' }],
      [item, { ...item, spec: '2450' }, { ...item, unit: '件' }],
    );
    const length = { ...item, unit: '米', qty: 1.00001 };
    expect(
      materialRows([length], [{ ...length, qty: 1.00002 }])[0]?.delta,
    ).toBe(0);
    expect(rows.map((r) => r.delta)).toEqual([0, -1, 1, 1]);
    expect(rows[0]?.sources.map((s) => s.row.location)).toEqual(['A', 'A']);
  });
  it('区分拆框顺序变化及删除的补充规则，忽略属性排列差异', () => {
    const before = {
      splitting: { wide: [992, 496] },
      rules: [{ kind: 'review', per: 'plan', name: '检查' }],
      deckMm: 15,
    };
    const after = {
      deckMm: 15,
      rules: [],
      splitting: { wide: [496, 992] },
    };
    expect(
      settingsRows(before, after, labels)
        .filter((row) => row.changed)
        .map((row) => row.key),
    ).toEqual([
      '拆框优先级 / 宽框',
      '补充规则 / #1 / 类型',
      '补充规则 / #1 / 适用对象',
      '补充规则 / #1 / 名称',
    ]);
  });
});
