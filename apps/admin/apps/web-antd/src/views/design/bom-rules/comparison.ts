import type { DesignBomRow } from '#/api/core/design/bom';
import type { DesignBomRuleSettings } from '#/api/core/design/bom-rules';

import { parameters, scopeLabels } from './options';

const labels: Record<string, string> = {
  ...Object.fromEntries(parameters.map((p) => [p.key, p.label])),
  ...scopeLabels,
  areaDecimals: '面积小数位',
  bottomCaps: '底盖数',
  topCaps: '顶盖数',
  capSku: '封盖料号',
  carpetSku: '地毯料号',
  columnSku: '立柱料号',
  connections: '连接配件',
  doors: '成品门',
  fixtureUnits: '展具单位',
  frames: '标准框',
  graphicSku: '画面料号',
  hemMm: '画面包边',
  middleBolt: '中间螺栓',
  splitting: '拆框优先级',
  trimMm: '画面裁切',
  wastePercent: '地毯损耗率',
  rules: '补充规则',
  sku: '料号',
  name: '名称',
  spec: '规格',
  enabled: '启用',
  width: '宽度',
  height: '高度',
  unit: '单位',
  quantity: '数量',
  per: '适用对象',
  kind: '类型',
  material: '补充物料',
  review: '待核提示',
  bolt: '螺栓',
  corner: '转角',
  raised: '抬高侧接',
  seam: '拼接',
  side: '侧接',
  horizontal: '横向',
  narrow: '窄框',
  wide: '宽框',
  end: '端框',
  counter: '接待台',
  meeting: '洽谈',
  display: '展示',
  other: '其他',
};
function flatten(value: unknown, path: string[], out: Map<string, string>) {
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === 'number')
  ) {
    out.set(path.join(' / '), value.join(' → ') || '空');
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value))
      flatten(
        v,
        [
          ...path,
          Array.isArray(value) ? `#${Number(k) + 1}` : (labels[k] ?? k),
        ],
        out,
      );
  } else {
    let text = String(value);
    if (typeof value === 'boolean') {
      text = value ? '是' : '否';
    }
    out.set(
      path.join(' / '),
      ['类型', '适用对象'].includes(path.at(-1) ?? '')
        ? (labels[text] ?? text)
        : text,
    );
  }
}
export function settingsRows(
  before: DesignBomRuleSettings,
  after: DesignBomRuleSettings,
) {
  const current = new Map<string, string>();
  const target = new Map<string, string>();
  flatten(before, [], current);
  flatten(after, [], target);
  return [...new Set([...current.keys(), ...target.keys()])].map((key) => ({
    key,
    current: current.get(key) ?? '—',
    target: target.get(key) ?? '—',
    changed: current.get(key) !== target.get(key),
  }));
}
export function materialRows(current: DesignBomRow[], draft: DesignBomRow[]) {
  const rows = new Map<
    string,
    {
      key: string;
      item: DesignBomRow;
      current: number;
      draft: number;
      sources: Array<{ version: string; row: DesignBomRow }>;
    }
  >();
  function append(list: DesignBomRow[], version: 'current' | 'draft') {
    for (const item of list) {
      const key = JSON.stringify([
        item.group,
        item.name,
        item.sku,
        item.spec,
        item.unit,
      ]);
      const row = rows.get(key) ?? {
        key,
        item,
        current: 0,
        draft: 0,
        sources: [] as Array<{ version: string; row: DesignBomRow }>,
      };
      row[version] += item.qty;
      row.sources.push({
        version: version === 'current' ? '生效' : '草稿',
        row: item,
      });
      rows.set(key, row);
    }
  }
  append(current, 'current');
  append(draft, 'draft');
  return [...rows.values()].map((r) => ({
    ...r,
    delta: Number((r.draft - r.current).toFixed(8)),
  }));
}
