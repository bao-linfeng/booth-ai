import type { Project, QuotationItem } from '#/api/core/projects';

import { isDecimal, isQuantity } from './quotation-math';

function canonicalQuantity(value: string) {
  const [integer, fraction = ''] = value.split('.');
  return `${integer}.${fraction.replace(/0+$/, '')}`;
}

export function designReviewIssues(project: Project, lines: QuotationItem[]) {
  const issues: string[] = [];
  if (project.sourceType !== 'design_quote') return issues;
  const snapshot = project.designSnapshot;
  if (
    !snapshot?.bomVersionId ||
    snapshot.issues.some((issue) => issue.severity === 'error')
  ) {
    issues.push('设计或工程清单不可用');
  } else if (
    !snapshot.reviewed &&
    snapshot.issues.some((issue) => issue.severity === 'warning')
  ) {
    issues.push('请在「设计与物料快照」中完成工程复核');
  }

  const bom = project.materials.bom?.items ?? [];
  if (bom.length === 0) issues.push('无可用的冻结清单');
  const sources = new Map(bom.map((item) => [item.id, item]));
  const imported = new Set<string>();
  for (const [index, line] of lines.entries()) {
    const reasons: string[] = [];
    const source = line.bomItemId ? sources.get(line.bomItemId) : undefined;
    if (source) {
      if (imported.has(source.id)) reasons.push('重复导入');
      imported.add(source.id);
      if (line.kind !== 'material') reasons.push('清单行须为材料');
    } else if (line.bomItemId) {
      reasons.push('清单行无效');
    }
    if (line.kind === 'material') {
      if (!line.erpCode?.trim()) reasons.push('待补 ERP 编码');
      if (!line.measurementConfirmed) reasons.push('未确认计量');
    }
    if (!line.name?.trim()) reasons.push('待补名称');
    if (!line.pricingUnit?.trim()) reasons.push('待补计价单位');
    if (!isQuantity(line.quantity)) reasons.push('数量无效');
    if (!isDecimal(line.unitPrice)) reasons.push('待补有效单价');
    if (
      line.kind === 'material' &&
      !line.differenceReason?.trim() &&
      (!source ||
        line.name !== source.productName ||
        (line.model ?? '') !== (source.productModel ?? '') ||
        (line.specificationMm ?? '') !== (source.specificationMm ?? '') ||
        line.pricingUnit !== source.pricingUnit ||
        canonicalQuantity(line.quantity) !== canonicalQuantity(source.quantity))
    )
      reasons.push('待填差异原因');
    if (reasons.length > 0)
      issues.push(
        `报价第 ${index + 1} 行「${line.name}」${reasons.join('、')}`,
      );
  }
  for (const item of bom) {
    if (!imported.has(item.id))
      issues.push(`清单第 ${item.ordinal} 行「${item.productName}」未导入`);
  }
  return issues;
}
