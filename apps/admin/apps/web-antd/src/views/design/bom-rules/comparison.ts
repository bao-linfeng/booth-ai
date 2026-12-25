import type { DesignBomRow } from '#/api/core/design/bom';
import type {
  RuleIssue,
  SimulationDifference,
} from '#/api/core/design/bom-rules';

export type ArrayItemKey = (
  path: readonly string[],
  item: unknown,
  index: number,
) => string | undefined;

export const differenceKinds: Record<SimulationDifference['kind'], string> = {
  added: '新增',
  removed: '移除',
  quantity: '数量',
  spec: '规格',
  basis: '计算依据',
  issues: '待核事项',
  metric: '指标',
};

export function warningDifferences(issue: RuleIssue): SimulationDifference[] {
  const raw = issue.params?.differences;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is SimulationDifference =>
      item !== null &&
      typeof item === 'object' &&
      typeof item.kind === 'string' &&
      item.kind in differenceKinds &&
      typeof item.label === 'string' &&
      typeof item.before === 'string' &&
      typeof item.after === 'string',
  );
}

export function formatIssuePath(
  path: string | undefined,
  labels: Record<string, string>,
  settings?: unknown,
  arrayItemKey?: ArrayItemKey,
): string | undefined {
  if (!path) return undefined;
  const tokens = path
    .replaceAll(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean);
  if (tokens.length === 0) return path;
  const display: string[] = [];
  const rawPath: string[] = [];
  let cursor: unknown = settings;
  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      const index = Number(token);
      const item = Array.isArray(cursor) ? cursor[index] : undefined;
      const extracted = arrayItemKey?.(rawPath, item, index)?.trim();
      display.push(extracted || `#${index + 1}`);
      rawPath.push(token);
      cursor = item;
    } else {
      display.push(labels[token] ?? token);
      rawPath.push(token);
      cursor =
        cursor !== null && typeof cursor === 'object' && !Array.isArray(cursor)
          ? (cursor as Record<string, unknown>)[token]
          : undefined;
    }
  }
  return display.join(' / ');
}

function flatten(
  labels: Record<string, string>,
  value: unknown,
  displayPath: string[],
  rawPath: string[],
  out: Map<string, string>,
  arrayItemKey?: ArrayItemKey,
) {
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === 'number')
  ) {
    out.set(displayPath.join(' / '), value.join(' → ') || '空');
    return;
  }
  if (Array.isArray(value)) {
    const seen = new Map<string, number>();
    for (const [index, item] of value.entries()) {
      const extracted = arrayItemKey?.(rawPath, item, index)?.trim();
      let segment = extracted || `#${index + 1}`;
      const count = seen.get(segment) ?? 0;
      seen.set(segment, count + 1);
      if (count > 0) segment = `${segment} (#${count + 1})`;
      flatten(
        labels,
        item,
        [...displayPath, segment],
        [...rawPath, String(index)],
        out,
        arrayItemKey,
      );
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value))
      flatten(
        labels,
        v,
        [...displayPath, labels[k] ?? k],
        [...rawPath, k],
        out,
        arrayItemKey,
      );
  } else {
    let text = String(value);
    if (typeof value === 'boolean') {
      text = value ? '是' : '否';
    }
    out.set(
      displayPath.join(' / '),
      ['类型', '适用对象'].includes(displayPath.at(-1) ?? '')
        ? (labels[text] ?? text)
        : text,
    );
  }
}
export function settingsRows(
  before: unknown,
  after: unknown,
  labels: Record<string, string>,
  arrayItemKey?: ArrayItemKey,
) {
  const current = new Map<string, string>();
  const target = new Map<string, string>();
  flatten(labels, before, [], [], current, arrayItemKey);
  flatten(labels, after, [], [], target, arrayItemKey);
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
