import type { BomItem, Project, QuotationItem } from '#/api/core/projects';

import {
  currencyScales,
  isDecimal,
  isQuantity,
  lineAmount,
} from './quotation-math';

function canonicalQuantity(value: string) {
  const [integer, fraction = ''] = value.split('.');
  return `${integer}.${fraction.replace(/0+$/, '')}`;
}

export type Reference = Pick<
  BomItem,
  'defaultUnit' | 'referenceCurrency' | 'referencePrice' | 'referencePriceBasis'
>;

const taxLabels: Record<string, string> = {
  included: '含税',
  excluded: '不含税',
  not_applicable: '税费不适用',
};

export function referenceText(source: Reference, quantity?: string) {
  const {
    referenceCurrency,
    referencePrice,
    referencePriceBasis,
    defaultUnit,
  } = source;
  if (
    !referenceCurrency ||
    !isDecimal(referencePrice) ||
    !referencePriceBasis ||
    !defaultUnit
  )
    return '无参考价';
  const amount = lineAmount(
    quantity,
    referencePrice,
    currencyScales[referenceCurrency] ?? 2,
  );
  return `${referenceCurrency} ${referencePrice}/${defaultUnit} · ${taxLabels[referencePriceBasis]}${amount ? ` · 小计 ${amount}` : ''}`;
}

export function canAdopt(
  source: Reference,
  line: QuotationItem,
  currency: string,
  basis: string,
) {
  return (
    isDecimal(source.referencePrice) &&
    line.kind === 'material' &&
    source.defaultUnit === line.pricingUnit &&
    source.referenceCurrency === currency &&
    source.referencePriceBasis === basis
  );
}

function differenceRequired(
  source: BomItem | undefined,
  line: QuotationItem,
  currency: string,
  basis: string,
) {
  if (line.kind !== 'material' || line.differenceReason?.trim()) return false;
  if (
    !source ||
    line.name !== source.productName ||
    (line.model ?? '') !== (source.productModel ?? '') ||
    (line.specificationMm ?? '') !== (source.specificationMm ?? '') ||
    line.pricingUnit !== source.pricingUnit ||
    canonicalQuantity(line.quantity) !== canonicalQuantity(source.quantity)
  )
    return true;
  if (!isDecimal(line.unitPrice)) return false;
  const price = canonicalQuantity(line.unitPrice);
  return (
    (isDecimal(source.unitPrice) &&
      price !== canonicalQuantity(source.unitPrice)) ||
    (isDecimal(source.referencePrice) &&
      (price !== canonicalQuantity(source.referencePrice) ||
        source.referenceCurrency !== currency ||
        source.referencePriceBasis !== basis))
  );
}

export function reviewQuotationRows(
  project: Project,
  lines: QuotationItem[],
  sources: ReadonlyMap<string, BomItem>,
  currency: string,
  basis: string,
) {
  const issues: string[] = [];
  const manualWithoutBom =
    project.sourceType === 'custom_request' &&
    project.schemeCode === null &&
    sources.size === 0;
  const invalidRows: number[] = [];
  const unpriced: number[] = [];
  let differenceIssue = '';
  const design = project.sourceType === 'design_quote';
  const snapshot = project.designSnapshot;
  if (
    design &&
    (!snapshot?.bomVersionId ||
      snapshot.issues.some((issue) => issue.severity === 'error'))
  ) {
    issues.push('设计或工程清单不可用');
  } else if (
    design &&
    snapshot &&
    !snapshot.reviewed &&
    snapshot.issues.some((issue) => issue.severity === 'warning')
  ) {
    issues.push('请在「设计与物料快照」中完成工程复核');
  }

  if (design && sources.size === 0) issues.push('无可用的冻结清单');
  if (lines.length === 0) issues.push('还没有报价行，补全后才能发送');
  const imported = new Set<string>();
  for (const [index, line] of lines.entries()) {
    const reasons: string[] = [];
    const source = line.bomItemId ? sources.get(line.bomItemId) : undefined;
    if (source) {
      if (imported.has(source.id)) reasons.push('重复导入');
      if (
        source.measurementKind === 'count' &&
        canonicalQuantity(line.quantity).split('.')[1]
      )
        reasons.push('件数必须为整数');
      imported.add(source.id);
      if (line.kind !== 'material') reasons.push('清单行须为材料');
    } else if (line.bomItemId) {
      reasons.push('清单行无效');
    }
    if (design && line.kind === 'material') {
      if (!line.erpCode?.trim()) reasons.push('待补 ERP 编码');
      if (!line.measurementConfirmed) reasons.push('未确认计量');
    }
    if (!line.name?.trim()) reasons.push('待补名称');
    if (!line.pricingUnit?.trim()) reasons.push('待补计价单位');
    const invalidQuantity = !isQuantity(line.quantity);
    const missingPrice = line.unitPrice === null || line.unitPrice === '';
    const invalidPrice = !missingPrice && !isDecimal(line.unitPrice);
    if (invalidQuantity || invalidPrice) invalidRows.push(index + 1);
    if (invalidQuantity) reasons.push('数量无效');
    if (invalidPrice || (design && missingPrice)) reasons.push('待补有效单价');
    if (!design && missingPrice) unpriced.push(index + 1);
    if (
      !manualWithoutBom &&
      differenceRequired(source, line, currency, basis)
    ) {
      differenceIssue ||= `请填写报价第 ${index + 1} 行的差异原因`;
      reasons.push('待填差异原因');
    }
    if (reasons.length > 0)
      issues.push(
        `报价第 ${index + 1} 行「${line.name}」${reasons.join('、')}`,
      );
  }
  if (unpriced.length > 0)
    issues.push(`第 ${unpriced.join('、')} 行未填单价，补全价格后才能发送`);
  const draftIssue =
    invalidRows.length > 0
      ? `第 ${invalidRows.join('、')} 行数量或单价格式不正确：数量需大于 0，最多 12 位整数、6 位小数；单价可留空表示待补。`
      : differenceIssue;
  return { draftIssue, issues, manualWithoutBom };
}

/** 发送当天仍有效，按报价指定的时区判断。 */
export function quotationValidityIssue(validUntil: string, timeZone: string) {
  if (!timeZone || !/^\d{4}-\d{2}-\d{2}$/.test(validUntil))
    return '请填写有效期和时区';
  try {
    if (new Date(validUntil).toISOString().slice(0, 10) !== validUntil)
      return '报价有效期无效';
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone }).format(
      new Date(),
    );
    if (validUntil < today) return '报价已过期，请更新有效期后再发送';
  } catch {
    return '报价有效期或时区无效';
  }
}
