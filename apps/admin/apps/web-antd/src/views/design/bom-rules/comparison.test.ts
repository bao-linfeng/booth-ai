import { describe, expect, it } from 'vitest';

import {
  formatIssuePath,
  materialRows,
  settingsRows,
  warningDifferences,
} from './comparison';
import { fs62ArrayItemKey, resolveFs62PathTab } from './fs62';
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
  it('使用语义化数组项标识对比标准框、成品门、连接件与补充规则，避免删除错位', () => {
    const before = {
      frames: [
        { width: 496, height: 496, sku: 'FS62-496x496', enabled: true },
        { width: 496, height: 992, sku: 'FS62-496x992', enabled: true },
      ],
      doors: [{ height: 2480, sku: 'FS62-992x2480M', enabled: true }],
      connections: {
        corner: [
          { sku: 'FS62-AC0014', quantity: 1 },
          { sku: 'FS62-AC0002', quantity: 2 },
          { sku: 'EX-1', quantity: 1 },
          { sku: 'EX-2', quantity: 2 },
        ],
      },
      rules: [
        { kind: 'review', per: 'plan', name: '首条规则' },
        { kind: 'review', per: 'wall', name: '保留规则' },
      ],
    };
    const after = {
      frames: [
        { width: 496, height: 496, sku: 'FS62-496x496-V2', enabled: true },
        { width: 496, height: 992, sku: 'FS62-496x992', enabled: false },
      ],
      doors: [{ height: 2480, sku: 'FS62-992x2480M', enabled: false }],
      connections: {
        corner: [
          { sku: 'FS62-AC0014', quantity: 1 },
          { sku: 'FS62-AC0002', quantity: 2 },
          { sku: 'EX-2', quantity: 2 },
        ],
      },
      rules: [{ kind: 'review', per: 'wall', name: '保留规则' }],
    };
    const changed = settingsRows(before, after, labels, fs62ArrayItemKey)
      .filter((row) => row.changed)
      .map((row) => [row.key, row.current, row.target]);
    expect(changed).toEqual([
      ['标准框 / 496×496 mm / 料号', 'FS62-496x496', 'FS62-496x496-V2'],
      ['标准框 / 496×992 mm / 启用', '是', '否'],
      ['成品门 / 2480 mm / 启用', '是', '否'],
      ['连接配件 / 转角 / EX-1 / 料号', 'EX-1', '—'],
      ['连接配件 / 转角 / EX-1 / 数量', '1', '—'],
      ['补充规则 / 首条规则 / 类型', '待核提示', '—'],
      ['补充规则 / 首条规则 / 适用对象', '整套设计', '—'],
      ['补充规则 / 首条规则 / 名称', '首条规则', '—'],
    ]);
  });
  it('同数组出现重复标识时自动编号，不覆盖原有条目', () => {
    const rows = settingsRows(
      {
        rules: [
          { kind: 'review', per: 'plan', name: '同名' },
          { kind: 'review', per: 'wall', name: '同名' },
        ],
      },
      {
        rules: [{ kind: 'review', per: 'plan', name: '同名' }],
      },
      labels,
      fs62ArrayItemKey,
    ).filter((row) => row.changed);
    expect(rows.map((row) => row.key)).toEqual([
      '补充规则 / 同名 (#2) / 类型',
      '补充规则 / 同名 (#2) / 适用对象',
      '补充规则 / 同名 (#2) / 名称',
    ]);
  });
  it('将校验路径格式化为中文语义并映射到对应配置 Tab', () => {
    const current = {
      frames: [
        { width: 496, height: 992, sku: 'FS62-496x992', enabled: false },
      ],
      doors: [{ height: 2480, sku: 'FS62-992x2480M', enabled: true }],
      connections: { seam: [{ sku: 'FS62-AC0016' }] },
      rules: [{ kind: 'material', name: '加固套件', sku: 'SUP-1' }],
    };
    expect(
      formatIssuePath('frames[0].enabled', labels, current, fs62ArrayItemKey),
    ).toBe('标准框 / 496×992 mm / 启用');
    expect(
      formatIssuePath('connections.seam[1]', labels, current, fs62ArrayItemKey),
    ).toBe('连接配件 / 拼接 / 连接螺丝');
    expect(
      formatIssuePath('rules[0].sku', labels, current, fs62ArrayItemKey),
    ).toBe('补充规则 / 加固套件 / 料号');
    expect(formatIssuePath('graphicSku', labels, current)).toBe('画面料号');
    expect(resolveFs62PathTab('frames[12].enabled')).toBe('product');
    expect(resolveFs62PathTab('splitting.wide')).toBe('frames');
    expect(resolveFs62PathTab('connections.seam[1]')).toBe('connections');
    expect(resolveFs62PathTab('capSku')).toBe('columns');
    expect(resolveFs62PathTab('doors[1].sku')).toBe('columns');
    expect(resolveFs62PathTab('graphicSku')).toBe('graphics');
    expect(resolveFs62PathTab('fixtureUnits.meeting')).toBe('floor');
    expect(resolveFs62PathTab('rules[0].sku')).toBe('supplement');
  });
  it('安全提取 STANDARD_CASE_CHANGED 警告中的 differences', () => {
    expect(
      warningDifferences({
        code: 'STANDARD_CASE_CHANGED',
        severity: 'warning',
        message: '单面标准墙 的算量结果有变化',
        params: {
          differences: [
            {
              kind: 'quantity',
              label: 'FS62-AC0001 大螺栓组合件',
              before: '6套',
              after: '12套',
            },
            { kind: 'invalid', label: '忽略', before: '', after: '' },
          ],
        },
      }),
    ).toEqual([
      {
        kind: 'quantity',
        label: 'FS62-AC0001 大螺栓组合件',
        before: '6套',
        after: '12套',
      },
    ]);
    expect(
      warningDifferences({
        code: 'FS62_FRAME_DISABLED',
        severity: 'warning',
        message: '存在停用规格',
      }),
    ).toEqual([]);
  });
});
