import { digest } from '../../lib/digest.js';
import type { BomRow } from '../design/bom/types.js';

export const conversionVersion = 1;
export interface Mapping {
  sku: string;
  erpCode: string;
  productModel: string;
}
const counts = new Set(['件', '套', '个', '块', '根', '片', '组', '台', '张', '支', '只', '把', '条', '对', 'pcs', 'pc']);
function measure(source: string, qty: number) {
  const unit = source.trim().toLowerCase();
  if (counts.has(unit) && Number.isInteger(qty)) return { measurementKind: 'count', pricingUnit: unit, quantity: String(qty) };
  const length = new Map([
    ['mm', 1000],
    ['毫米', 1000],
    ['cm', 100],
    ['厘米', 100],
    ['米', 1],
    ['m', 1],
  ]).get(unit);
  const area = new Map([
    ['mm²', 1e6],
    ['mm2', 1e6],
    ['平方毫米', 1e6],
    ['cm²', 1e4],
    ['cm2', 1e4],
    ['平方米', 1],
    ['m2', 1],
    ['m²', 1],
    ['㎡', 1],
  ]).get(unit);
  if (length || area) {
    const value = Number((qty / (length ?? area!)).toFixed(6));
    if (value > 0) return { measurementKind: length ? 'length' : 'area', pricingUnit: length ? 'm' : 'm²', quantity: String(value) };
  }
  return { measurementKind: null, pricingUnit: '', quantity: String(Number(qty.toFixed(6))) };
}
// UUIDv8 scoped to the immutable engineering version and original row position.
function lineId(version: string, index: number) {
  const h = digest([conversionVersion, version, index]);
  return [h.slice(0, 8), h.slice(8, 12), '8' + h.slice(13, 16), 'a' + h.slice(17, 20), h.slice(20, 32)].join('-');
}
export function convertMaterials(version: string, rows: BomRow[], mappings: Mapping[]) {
  const catalog = new Map(mappings.map(m => [m.sku, m]));
  const groups = new Map<string, BomRow[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.sku, row.name, row.spec, row.unit]);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return Array.from(groups.values(), (sources, index) => {
    const row = sources[0]!;
    const sourceQuantity = sources.reduce((sum, s) => sum + s.qty, 0);
    const mapped = catalog.get(row.sku);
    const spec = row.spec.trim();
    return {
      id: lineId(version, index),
      ordinal: index + 1,
      sku: row.sku,
      sourceQuantity,
      sourceUnit: row.unit,
      sources,
      productName: row.name.trim() || row.sku,
      productModel: mapped?.productModel ?? row.sku,
      erpCode: mapped?.erpCode ?? null,
      specificationMm: /^\d+(?:\s*[xX×*]\s*\d+)*\s*mm$/i.test(spec) ? spec.replace(/\s*mm$/i, '').replace(/\s*[xX×*]\s*/g, '×') : spec,
      ...measure(row.unit, sourceQuantity),
      unitPrice: null,
    };
  });
}
