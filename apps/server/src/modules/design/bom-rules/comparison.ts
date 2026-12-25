import type { BomRow } from '../bom/types.js';
import type { BomResult } from '../product-systems/types.js';

type Difference = {
  kind: 'added' | 'removed' | 'quantity' | 'spec' | 'basis' | 'issues' | 'metric';
  label: string;
  before: string;
  after: string;
};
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
// Area settings allow six decimals. Lengths use millimetre precision, pieces are integral.
function quantity(row: BomRow) {
  const digits = ['㎡', 'm²', '平方米', 'm2'].includes(row.unit) ? 6 : ['m', '米'].includes(row.unit) ? 3 : 0;
  return Number(row.qty.toFixed(digits)) + row.unit;
}
const basis = (r: BomRow) =>
  r.basis
    ?.map(b => [b.location, b.rule, b.formula].filter(Boolean).join(' · ') + ' → ' + quantity({ ...r, qty: b.qty }))
    .sort()
    .join('\n') ?? '';
const label = (r: BomRow) => [r.sku, r.name, r.location].filter(Boolean).join(' ');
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
