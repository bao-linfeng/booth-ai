import { createHash } from 'node:crypto';
import { compare, compareMaterials } from './comparison.js';
import type {
  LayoutSnapshot,
  ProductSystemContext,
  ParsedBomRules,
  RuleIssue,
  StandardCase,
  ValidationResult,
} from '../product-systems/types.js';

import type pg from 'pg';
import { missing } from './repository.js';
export async function simulationLayout(
  client: pg.PoolClient,
  systemId: string,
  cases: readonly StandardCase[],
  source: 'case' | 'design' | 'bom',
  id: string,
) {
  if (source === 'case') return cases.find(c => c.id === id)?.layout ?? missing();
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) missing();
  const query =
    source === 'bom'
      ? `SELECT b.layout FROM design_bom_versions b JOIN design_records d ON d.id=b.design_id
 WHERE b.id=$1 AND d.product_system_id=$2 AND d.status='saved'`
      : `SELECT coalesce(d.layout,
 (SELECT layout FROM design_bom_versions WHERE design_id=d.id ORDER BY revision DESC LIMIT 1),
 (SELECT layout - 'artworkFiles' - 'previewFaces' FROM design_model_jobs WHERE design_id=d.id ORDER BY created_at DESC LIMIT 1)) AS layout
 FROM design_records d WHERE d.id=$1 AND d.product_system_id=$2 AND d.status='saved'`;
  return (await client.query<{ layout: LayoutSnapshot | null }>(query, [id, systemId])).rows[0]?.layout ?? missing();
}

export function bind(system: ProductSystemContext, version: number, rules: ParsedBomRules) {
  return {
    version,
    calculate: (layout: LayoutSnapshot) => rules.calculate({ productSystemCode: system.code, productSystemId: system.id, layout, version }),
  };
}
type Calculator = ReturnType<typeof bind>;
export function simulate(layout: LayoutSnapshot, a: Calculator, b: Calculator) {
  const current = a.calculate(layout),
    draft = b.calculate(layout);
  return { layout, current, draft, differences: compare(current, draft), materials: compareMaterials(current.rows, draft.rows) };
}
export function validateCases(cases: readonly StandardCase[], candidate: Calculator, validation: ValidationResult, current?: Calculator) {
  const errors = [...validation.errors],
    warnings = [...validation.warnings];
  if (!errors.length)
    for (const sample of cases) {
      const result = candidate.calculate(sample.layout);
      for (const issue of result.issues) {
        if (issue.severity === 'error' && !sample.expectedErrorCodes?.includes(issue.code)) errors.push({ ...issue, sourceId: sample.id });
      }
      if (current) {
        const differences = compare(current.calculate(sample.layout), result);
        if (differences.length)
          warnings.push({
            code: 'STANDARD_CASE_CHANGED',
            severity: 'warning',
            message: sample.name + ' 的算量结果有变化',
            sourceId: sample.id,
            params: { differences },
          });
      }
    }
  return { errors, warnings };
}

export function review(
  system: ProductSystemContext,
  current: Calculator,
  rules: ParsedBomRules,
  revision: number,
  cases: readonly StandardCase[],
  materialWarnings: RuleIssue[] = [],
) {
  const validation = validateCases(cases, bind(system, current.version + 1, rules), rules.validate(), current);
  validation.warnings.push(...materialWarnings);
  const reviewToken = createHash('sha256')
    .update(JSON.stringify([system.id, current.version, revision, validation]))
    .digest('hex');
  return { ...validation, reviewToken };
}
