import type { BomPreviewItem } from '#/api/core/bom';
import type { SchemeListRow } from '#/api/core/schemes';

import { describe, expect, it } from 'vitest';

import { compareRows, issues, summarize } from '../../../projects/bom/summary';
import { blocked, resultFor, spec } from '../rules';
const item: BomPreviewItem = {
  ordinal: 1,
  productName: '型材',
  sourceQuantity: '2',
  sourceUnit: '件',
  measurementKind: 'count',
  totalPrice: '0.1',
  totalWeightKg: '0',
};
describe('清单汇总与导入', () => {
  it('按计量单位分组，保留零值，标出缺项', () => {
    const other: BomPreviewItem = {
      ...item,
      ordinal: 2,
      sourceUnit: 'mm',
      measurementKind: 'length',
      totalPrice: '0.2',
      totalWeightKg: null,
    };
    expect(summarize([item, other])).toEqual({
      kinds: 1,
      quantities: '2 件 / 2 mm',
      price: 0.3,
      weight: 0,
      missingWeight: 1,
      missingPrice: 0,
    });
    expect(issues(other)).toContain('缺重量');
    expect(summarize([other]).weight).toBe('—');
  });
  it('按序号展示新增、移除和数值变化，忽略相同数值的小数位', () => {
    expect(
      compareRows(
        [item, { ...item, ordinal: 3 }],
        [
          { ...item, totalPrice: '0.100', sourceQuantity: '4' },
          { ...item, ordinal: 2 },
        ],
      ),
    ).toEqual(['#1 数量 2 → 4', '新增 #2 型材', '移除 #3 型材']);
  });
});
it('发布阻断项跳转到对应的维护页面，文件与结构化清单独立判断', () => {
  const s = {
    blockers: [
      'NO_OVERALL_REVIEW',
      'INVALID_TAGS',
      'MISSING_CHECKLIST',
      'BOM_NOT_VERIFIED',
      'RENDERING_MASK_MISMATCH',
    ],
  } as SchemeListRow;
  expect(blocked(s).map((rule) => rule.tab)).toEqual([
    'basic',
    'assets',
    'checklist',
    'checklist',
    'publish',
  ]);
  expect(resultFor('RENDERING_MASK_MISMATCH', ['MASK_COUNT'])).toBe(
    '待补齐图片',
  );
  expect(resultFor('ASSETS_CHANGED_AFTER_REVIEW', ['NO_OVERALL_REVIEW'])).toBe(
    '待审核',
  );
  expect(blocked({ ...s, blockers: null })).toEqual([]);
  expect(
    spec(
      {
        ...s,
        lengthMm: 3000,
        widthMm: 4000,
        heightMm: 2500,
        areaM2: '12',
        openingCount: 2,
      },
      {},
    ),
  ).toContain('3000 × 4000 × 2500 mm · 12 m² · 2 面开口');
});
