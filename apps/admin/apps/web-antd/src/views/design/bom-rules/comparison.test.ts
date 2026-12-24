import type { DesignBomRuleSettings } from '#/api/core/design/bom-rules';

import { describe, expect, it } from 'vitest';

import { materialRows, settingsRows } from './comparison';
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
    expect(rows.map((r) => r.delta)).toEqual([-1, 1, 1]);
    expect(rows[0]?.sources.map((s) => s.row.location)).toEqual([
      'A',
      'B',
      'A',
    ]);
  });
  it('区分拆框顺序变化及删除的补充规则，忽略属性排列差异', () => {
    const before = {
      splitting: { wide: [992, 496] },
      rules: [{ kind: 'review', per: 'plan', name: '检查' }],
      deckMm: 15,
    } as DesignBomRuleSettings;
    const after = {
      deckMm: 15,
      rules: [],
      splitting: { wide: [496, 992] },
    } as unknown as DesignBomRuleSettings;
    expect(
      settingsRows(before, after)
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
