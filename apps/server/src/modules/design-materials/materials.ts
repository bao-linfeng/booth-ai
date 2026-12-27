import { digest } from '../../lib/digest.js';

export const conversionVersion = 3;
export interface Mapping {
  sku: string;
  erpCode: string;
  productModel: string;
  sourceUnit?: string;
  measurementKind?: 'length' | 'count' | 'area';
  factor?: number;
  productName?: string;
  defaultUnit?: string | null;
  referencePrice?: string | null;
  referenceCurrency?: string | null;
  referencePriceBasis?: string | null;
  enabled?: boolean;
  remark?: string | null;
}
const counts = new Set(['件', '面', '樘', '套', '个', '块', '根', '片', '组', '台', '张', '支', '只', '把', '条', '对', 'pcs', 'pc']);
export function validDefaultUnit(kind: string, unit: string) {
  return kind === 'length' ? unit === 'm' : kind === 'area' ? unit === 'm²' : kind === 'count' && counts.has(unit);
}
export function measure(source: string, qty: number, mapping?: Mapping) {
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
  if (!length && !area && !counts.has(unit) && mapping?.measurementKind && mapping.factor && mapping.sourceUnit === source.trim()) {
    const measurementKind = mapping.measurementKind;
    const quantity = Number((qty * mapping.factor).toFixed(6));
    if (quantity > 0 && quantity < 1e12 && (measurementKind !== 'count' || Number.isInteger(quantity)))
      return { measurementKind, pricingUnit: { count: '件', length: 'm', area: 'm²' }[measurementKind], quantity: String(quantity) };
  }
  return { measurementKind: null, pricingUnit: '', quantity: String(Number(qty.toFixed(6))) };
}
// UUIDv8 scoped to the immutable engineering version and original row position.
function lineId(version: string, index: number) {
  const h = digest([conversionVersion, version, index]);
  return [h.slice(0, 8), h.slice(8, 12), '8' + h.slice(13, 16), 'a' + h.slice(17, 20), h.slice(20, 32)].join('-');
}
export function convertMaterials<Row extends { sku: string; name: string; spec: string; unit: string; qty: number }>(
  version: string,
  rows: Row[],
  mappings: Mapping[],
) {
  const catalog = new Map(mappings.filter(m => m.enabled !== false).map(m => [m.sku, m]));
  const groups = new Map<string, Row[]>();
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
    const measurement = measure(row.unit, sourceQuantity, mapped);
    const compatible =
      measurement.measurementKind &&
      mapped?.measurementKind === measurement.measurementKind &&
      mapped.defaultUnit &&
      validDefaultUnit(measurement.measurementKind, mapped.defaultUnit) &&
      (mapped.defaultUnit === measurement.pricingUnit || mapped.sourceUnit === row.unit.trim());
    const priced = compatible && mapped.referencePrice != null && mapped.referenceCurrency && mapped.referencePriceBasis;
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
      ...measurement,
      pricingUnit: compatible ? mapped.defaultUnit! : measurement.pricingUnit,
      defaultUnit: mapped?.defaultUnit ?? null,
      referencePrice: priced ? mapped.referencePrice! : null,
      referenceCurrency: priced ? mapped.referenceCurrency! : null,
      referencePriceBasis: priced ? mapped.referencePriceBasis! : null,
      unitPrice: null,
    };
  });
}
