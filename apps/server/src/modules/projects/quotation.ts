import { currencyScales, projectError, validDate } from './domain.js';
import type { ProjectRecord } from './repository.js';
import type { BomSnapshotItem } from './snapshot.js';

export interface QuotationItem {
  clientLineId: string;
  kind: 'material' | 'graphic' | 'transport' | 'installation' | 'other';
  bomItemId?: string;
  name: string;
  model?: string;
  specificationMm?: string;
  quantity: string;
  pricingUnit: string;
  unitPrice: string | null;
  erpCode?: string;
  notes?: string;
  measurementConfirmed?: boolean;
  differenceReason?: string;
}
export interface QuotationInput {
  scopeMode?: 'full' | 'partial';
  requestKey: string;
  expectedRevision: number;
  expectedQuotationRevision: number;
  currency: string;
  priceBasis: 'included' | 'excluded' | 'not_applicable';
  validUntil: string;
  validityTimeZone: string;
  items: QuotationItem[];
  terms: string;
  inclusions: string;
  exclusions: string;
  changeReason: string;
}
export interface CalculatedQuotation extends Omit<QuotationInput, 'requestKey' | 'expectedRevision' | 'expectedQuotationRevision'> {
  items: (QuotationItem & { lineAmount: string | null })[];
  currencyScale: number;
  roundingMode: 'HALF_UP';
  totalAmount: string | null;
  completeness: 'incomplete' | 'ready';
  validationIssues: string[];
  excludedKinds?: QuotationItem['kind'][];
  excludedMaterials?: string[];
}
export interface SavedQuotation extends CalculatedQuotation {
  quotationNo: string;
  revision: number;
  createdAt: string;
  createdBy: string;
}
const unit = 1000000n;
export function decimalUnits(value: string): bigint {
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/.test(value)) throw projectError('QUOTATION_RULE_INVALID', 422);
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * unit + BigInt(fraction.padEnd(6, '0'));
}
function amount(value: bigint, scale: number): string {
  if (!scale) return String(value);
  const divisor = 10n ** BigInt(scale);
  return `${value / divisor}.${String(value % divisor).padStart(scale, '0')}`;
}
export function lineAmount(quantity: string, price: string, scale: number): string {
  const product = decimalUnits(quantity) * decimalUnits(price);
  const divisor = 10n ** BigInt(12 - scale);
  return amount((product + divisor / 2n) / divisor, scale);
}
const kindByScope: Record<string, QuotationItem['kind']> = {
  materials: 'material',
  graphics: 'graphic',
  transport: 'transport',
  installation: 'installation',
  other: 'other',
};

export function calculateQuotation(
  input: QuotationInput,
  bom: BomSnapshotItem[],
  designIssues?: string[],
  scopeCodes: string[] = bom.length ? ['materials'] : [],
  project?: Pick<ProjectRecord, 'sourceType' | 'schemeCode'>,
): CalculatedQuotation {
  const scale = currencyScales[input.currency];
  if (
    scale === undefined ||
    !validDate(input.validUntil) ||
    !input.changeReason.trim() ||
    !['included', 'excluded', 'not_applicable'].includes(input.priceBasis)
  )
    throw projectError('QUOTATION_RULE_INVALID', 422);
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: input.validityTimeZone }).format(new Date());
  } catch {
    throw projectError('QUOTATION_RULE_INVALID', 422);
  }
  const ids = new Set<string>();
  const manualWithoutBom = project?.sourceType === 'custom_request' && project.schemeCode === null && !bom.length;
  const originals = new Map(bom.map(item => [item.id, item]));
  let total = 0n;
  const issues: string[] = [...(designIssues ?? [])];
  const scopeMode = input.scopeMode ?? 'full';
  const covered = new Set(input.items.map(item => item.kind));
  const seen = new Set<string>();
  for (const item of input.items) {
    if (item.bomItemId) {
      if (seen.has(item.bomItemId)) issues.push('BOM_DUPLICATE:' + item.bomItemId);
      seen.add(item.bomItemId);
    }
    if (designIssues && item.kind === 'material') {
      if (!item.measurementConfirmed || !item.pricingUnit.trim()) issues.push('MEASUREMENT_UNCONFIRMED:' + item.clientLineId);
      if (!item.erpCode?.trim()) issues.push('ERP_MISSING:' + item.clientLineId);
    }
  }
  if (designIssues && !bom.length) issues.push('DESIGN_BOM_MISSING');
  const missing = scopeCodes.includes('materials') ? bom.filter(item => !seen.has(item.id)) : [];
  const excludedKinds: QuotationItem['kind'][] = [];
  for (const code of scopeCodes) {
    const kind = kindByScope[code];
    // 没有冻结清单的人工需求由顾问手工定价，不要求逐行匹配材料。
    if (!kind || covered.has(kind)) continue;
    excludedKinds.push(kind);
    if (scopeMode === 'full' && (kind !== 'material' || !bom.length)) issues.push('SCOPE_MISSING:' + code);
  }
  if (scopeMode === 'full') {
    for (const item of missing) issues.push('BOM_MISSING:' + item.id);
  } else if (!input.exclusions.trim()) issues.push('EXCLUSIONS_REQUIRED');
  if (!input.items.length) issues.push('EMPTY_ITEMS');
  const items = input.items.map(item => {
    if (
      !item.clientLineId ||
      ids.has(item.clientLineId) ||
      !item.name.trim() ||
      (!item.pricingUnit.trim() && !(designIssues && item.kind === 'material')) ||
      decimalUnits(item.quantity) <= 0n ||
      !['material', 'graphic', 'transport', 'installation', 'other'].includes(item.kind)
    )
      throw projectError('QUOTATION_RULE_INVALID', 422);
    ids.add(item.clientLineId);
    if (item.bomItemId) {
      const original = originals.get(item.bomItemId);
      if (!original || item.kind !== 'material') throw projectError('INVALID_BOM_REFERENCE', 422);
      if (original.measurementKind === 'count' && decimalUnits(item.quantity) % unit !== 0n)
        issues.push('COUNT_INVALID:' + item.clientLineId);
      const priceChanged =
        item.unitPrice !== null &&
        ((original.unitPrice != null && decimalUnits(item.unitPrice) !== decimalUnits(original.unitPrice)) ||
          (original.referencePrice != null &&
            (input.currency !== original.referenceCurrency ||
              input.priceBasis !== original.referencePriceBasis ||
              decimalUnits(item.unitPrice) !== decimalUnits(original.referencePrice))));
      if (
        (priceChanged ||
          decimalUnits(item.quantity) !== decimalUnits(original.quantity) ||
          item.pricingUnit !== original.pricingUnit ||
          item.name !== original.productName ||
          (item.model ?? '') !== (original.productModel ?? '') ||
          (item.specificationMm ?? '') !== (original.specificationMm ?? '')) &&
        !item.differenceReason?.trim()
      )
        throw projectError('DIFFERENCE_REASON_REQUIRED', 422);
    } else if (item.kind === 'material' && !manualWithoutBom && !item.differenceReason?.trim())
      throw projectError('DIFFERENCE_REASON_REQUIRED', 422);
    const value = item.unitPrice === null ? null : lineAmount(item.quantity, item.unitPrice, scale);
    if (value === null) issues.push(`PRICE_MISSING:${item.clientLineId}`);
    else total += BigInt(value.replace('.', ''));
    return { ...item, lineAmount: value };
  });
  const { requestKey: _key, expectedRevision: _project, expectedQuotationRevision: _quote, ...body } = input;
  return {
    ...body,
    scopeMode,
    ...(scopeMode === 'partial'
      ? {
          excludedKinds,
          excludedMaterials: covered.has('material') ? missing.map(item => '#' + item.ordinal + ' ' + item.productName) : [],
        }
      : {}),
    items,
    currencyScale: scale,
    roundingMode: 'HALF_UP',
    totalAmount: items.some(item => item.lineAmount === null) ? null : amount(total, scale),
    completeness: issues.length ? 'incomplete' : 'ready',
    validationIssues: issues,
  };
}
export function localCalendarDate(timestamp: string | Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(
    new Date(timestamp),
  );
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function assertQuotationValid(quotation: Pick<SavedQuotation, 'validityTimeZone' | 'validUntil'>, at: string | Date) {
  if (localCalendarDate(at, quotation.validityTimeZone) > quotation.validUntil) throw projectError('QUOTATION_EXPIRED', 422);
}
