import type { BomRow } from '../bom/types.js';
import type { BomResult } from '../product-systems/types.js';

type Difference = {
  kind: 'added' | 'removed' | 'quantity' | 'spec' | 'basis' | 'issues' | 'metric';
  label: string;
  before: string;
  after: string;
};

export type MaterialComparisonRow = {
  key: string;
  item: BomRow;
  current: number;
  draft: number;
  delta: number;
  sources: Array<{ version: 'current' | 'draft'; row: BomRow }>;
};

// Lengths use millimetre precision (3 decimals). Other units (areas, weights, volumes, pieces)
// keep up to 6 decimals so floating-point noise is stripped without truncating decimal units like kg or L.
export function quantityPrecision(unit: string) {
  return ['m', '米'].includes(unit.trim()) ? 3 : 6;
}

export function roundQuantity(qty: number, unit: string) {
  return Number(qty.toFixed(quantityPrecision(unit)));
}

function group(rows: BomRow[]) {
  const groups = new Map<string, Map<string, BomRow>>();
  for (const row of rows) {
    const key = JSON.stringify([row.sku || [row.group, row.name], row.unit, row.location]);
    const specs = groups.get(key) ?? new Map<string, BomRow>();
    groups.set(key, specs);
    const prev = specs.get(row.spec);
    specs.set(row.spec, { ...row, qty: (prev?.qty ?? 0) + row.qty, basis: [...(prev?.basis ?? []), ...(row.basis ?? [])] });
  }
  return groups;
}
function quantity(row: BomRow) {
  return roundQuantity(row.qty, row.unit) + row.unit;
}
const basis = (r: BomRow) =>
  r.basis
    ?.map(b => [b.location, b.rule, b.formula].filter(Boolean).join(' · ') + ' → ' + quantity({ ...r, qty: b.qty }))
    .sort()
    .join('\n') ?? '';
const label = (r: BomRow) => [r.sku, r.name, r.location].filter(Boolean).join(' ');

export function compareMaterials(current: BomRow[], draft: BomRow[]): MaterialComparisonRow[] {
  const rows = new Map<
    string,
    {
      key: string;
      item: BomRow;
      current: number;
      draft: number;
      sources: Array<{ version: 'current' | 'draft'; row: BomRow }>;
    }
  >();
  function append(list: BomRow[], version: 'current' | 'draft') {
    for (const item of list) {
      const key = JSON.stringify([item.sku || [item.group, item.name], item.location, item.spec, item.unit]);
      const row = rows.get(key) ?? {
        key,
        item,
        current: 0,
        draft: 0,
        sources: [] as Array<{ version: 'current' | 'draft'; row: BomRow }>,
      };
      row[version] += item.qty;
      row.sources.push({ version, row: item });
      rows.set(key, row);
    }
  }
  append(current, 'current');
  append(draft, 'draft');
  return [...rows.values()].map(row => {
    const currentQty = roundQuantity(row.current, row.item.unit);
    const draftQty = roundQuantity(row.draft, row.item.unit);
    return {
      ...row,
      current: currentQty,
      draft: draftQty,
      delta: roundQuantity(draftQty - currentQty, row.item.unit),
    };
  });
}

export function compare(current: BomResult, draft: BomResult) {
  const changes: Difference[] = [];
  function add(kind: Difference['kind'], label: string, before: string, after: string) {
    if (before !== after) changes.push({ kind, label, before, after });
  }
  function match(a: BomRow, b: BomRow) {
    const name = label(b);
    add('spec', name, a.spec, b.spec);
    add('quantity', name, quantity(a), quantity(b));
    add('basis', name, basis(a), basis(b));
  }
  const left = group(current.rows),
    right = group(draft.rows);
  for (const key of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const a = left.get(key) ?? new Map<string, BomRow>(),
      b = right.get(key) ?? new Map<string, BomRow>();
    for (const spec of [...a.keys()].sort()) {
      const other = b.get(spec);
      if (other) {
        match(a.get(spec)!, other);
        a.delete(spec);
        b.delete(spec);
      }
    }
    if (a.size === 1 && b.size === 1) {
      match([...a.values()][0]!, [...b.values()][0]!);
      continue;
    }
    for (const r of a.values()) add('removed', label(r), r.spec + ' ' + quantity(r), '');
    for (const r of b.values()) add('added', label(r), '', r.spec + ' ' + quantity(r));
  }
  const issues = (r: BomResult) =>
    r.issues
      .map(i => [i.code, i.severity, i.sourceId, i.ruleId, i.sku, i.path, i.message].filter(Boolean).join(' '))
      .sort()
      .join('\n');
  add('issues', '待核事项', issues(current), issues(draft));
  for (const key of new Set([...Object.keys(current.metrics ?? {}), ...Object.keys(draft.metrics ?? {})])) {
    add('metric', key, String(current.metrics?.[key] ?? ''), String(draft.metrics?.[key] ?? ''));
  }
  return changes;
}
