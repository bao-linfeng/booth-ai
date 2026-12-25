import type { DesignBomRow } from '#/api/core/design/bom';
function flatten(
  labels: Record<string, string>,
  value: unknown,
  path: string[],
  out: Map<string, string>,
) {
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
        labels,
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
  before: unknown,
  after: unknown,
  labels: Record<string, string>,
) {
  const current = new Map<string, string>();
  const target = new Map<string, string>();
  flatten(labels, before, [], current);
  flatten(labels, after, [], target);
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
        item.sku || [item.group, item.name],
        item.location,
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
  return [...rows.values()].map((row) => {
    const { unit } = row.item;
    let digits = 0;
    if (['m2', 'm²', '㎡', '平方米'].includes(unit)) digits = 6;
    else if (['m', '米'].includes(unit)) digits = 3;
    const currentQty = Number(row.current.toFixed(digits));
    const draftQty = Number(row.draft.toFixed(digits));
    return {
      ...row,
      current: currentQty,
      draft: draftQty,
      delta: Number((draftQty - currentQty).toFixed(digits)),
    };
  });
}
