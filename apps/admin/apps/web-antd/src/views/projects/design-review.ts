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

export function differenceRequired(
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

export function designReviewIssues(
  project: Project,
  lines: QuotationItem[],
  currency: string,
  basis: string,
) {
  const issues: string[] = [];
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

  const bom = project.materials.bom?.items ?? [];
  if (design && bom.length === 0) issues.push('无可用的冻结清单');
  const sources = new Map(bom.map((item) => [item.id, item]));
  const imported = new Set<string>();
  for (const [index, line] of lines.entries()) {
    const reasons: string[] = [];
    const source = line.bomItemId ? sources.get(line.bomItemId) : undefined;
    if (source) {
      if (design && imported.has(source.id)) reasons.push('重复导入');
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
    if (!isQuantity(line.quantity)) reasons.push('数量无效');
    if (design && !isDecimal(line.unitPrice)) reasons.push('待补有效单价');
    if (differenceRequired(source, line, currency, basis))
      reasons.push('待填差异原因');
    if (reasons.length > 0)
      issues.push(
        `报价第 ${index + 1} 行「${line.name}」${reasons.join('、')}`,
      );
  }
  if (design)
    for (const item of bom) {
      if (!imported.has(item.id))
        issues.push(`清单第 ${item.ordinal} 行「${item.productName}」未导入`);
    }
  return issues;
}
