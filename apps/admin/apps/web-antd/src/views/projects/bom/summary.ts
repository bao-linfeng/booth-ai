import type { BomPreviewItem } from '#/api/core/bom';
type Row = BomPreviewItem;
export function issues(row: Row) {
  return [
    row.diffNote,
    !row.sourceQuantity && '缺数量',
    !row.sourceUnit && '缺单位',
    (row.totalWeightKg === null || row.totalWeightKg === undefined) && '缺重量',
    (row.totalPrice === null || row.totalPrice === undefined) && '缺金额',
  ]
    .filter(Boolean)
    .join('、');
}
function sum(values: string[]) {
  return values.length > 0
    ? Number(values.reduce((acc, value) => acc + Number(value), 0).toFixed(6))
    : '—';
}
export function summarize(items: Row[]) {
  const units = new Map<string, string[]>();
  const weights: string[] = [];
  const prices: string[] = [];
  const kinds = new Set<string>();
  for (const r of items) {
    kinds.add(
      r.erpCode ||
        JSON.stringify([r.productName, r.productModel, r.specificationMm]),
    );
    const key = r.sourceUnit || '单位缺失';
    if (!units.has(key)) units.set(key, []);
    if (r.sourceQuantity) units.get(key)?.push(r.sourceQuantity);
    if (r.totalWeightKg !== null && r.totalWeightKg !== undefined)
      weights.push(r.totalWeightKg);
    if (r.totalPrice !== null && r.totalPrice !== undefined)
      prices.push(r.totalPrice);
  }
  return {
    kinds: kinds.size,
    quantities: [...units]
      .map(([u, values]) => `${sum(values)} ${u}`)
      .join(' / '),
    weight: sum(weights),
    price: sum(prices),
    missingWeight: items.length - weights.length,
    missingPrice: items.length - prices.length,
  };
}
const fields = {
  productName: '名称',
  productModel: '型号',
  specificationMm: '规格',
  sourceQuantity: '数量',
  sourceUnit: '单位',
  measurementKind: '计量类型',
  erpCode: 'ERP',
  unitPrice: '单价',
  totalPrice: '金额',
  totalWeightKg: '重量',
};
export function compareRows(before: Row[], after: Row[]) {
  const old = new Map(before.map((r) => [r.ordinal, r]));
  const result: string[] = [];
  for (const row of after) {
    const prev = old.get(row.ordinal);
    old.delete(row.ordinal);
    if (!prev) {
      result.push(`新增 #${row.ordinal} ${row.productName}`);
      continue;
    }
    const changes = (Object.keys(fields) as (keyof typeof fields)[]).flatMap(
      (key) => {
        const a = prev[key] ?? '—';
        const b = row[key] ?? '—';
        return a === b ||
          ([
            'sourceQuantity',
            'totalPrice',
            'totalWeightKg',
            'unitPrice',
          ].includes(key) &&
            Number(a) === Number(b))
          ? []
          : [`${fields[key]} ${a} → ${b}`];
      },
    );
    if (changes.length > 0)
      result.push(`#${row.ordinal} ${changes.join('，')}`);
  }
  for (const r of old.values())
    result.push(`移除 #${r.ordinal} ${r.productName}`);
  return result;
}
