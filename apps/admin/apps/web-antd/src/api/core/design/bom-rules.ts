import type { DesignBomRow } from './bom';

import { requestClient } from '#/api/request';

export interface RuleSystem {
  id: string;
  name: string;
  productSystemCode: string;
  cases: { id: string; name: string }[];
  initialized: boolean;
  schemaVersion: null | number;
  capabilities: { bomRules: boolean; simulation: boolean; model: boolean };
}

export interface RuleIssue {
  code: string;
  message: string;
  severity: 'error' | 'warning';
  path?: string;
  sku?: string;
  ruleId?: string;
  sourceId?: string;
  params?: Record<string, unknown>;
}
export interface ValidationResult {
  errors: RuleIssue[];
  warnings: RuleIssue[];
}
export interface DesignBomRuleVersion {
  createdAt: string;
  createdBy: null | string;
  description: string;
  version: number;
  settings: unknown;
  schemaVersion: number;
}
export interface RuleDraft {
  validation: ValidationResult;
  baseVersion: number;
  revision: number;
  description: string;
  settings: unknown;
  schemaVersion: number;
}
export interface RuleLock {
  expectedVersion: number;
  expectedRevision: number;
}
interface SimulationBom {
  rows: DesignBomRow[];
  issues?: RuleIssue[];
  notes?: string[];
}
export interface SimulationDifference {
  kind:
    | 'added'
    | 'basis'
    | 'issues'
    | 'metric'
    | 'quantity'
    | 'removed'
    | 'spec';
  label: string;
  before: string;
  after: string;
}
export interface SimulationMaterialRow {
  key: string;
  item: DesignBomRow;
  current: number;
  draft: number;
  delta: number;
  sources: Array<{ version: 'current' | 'draft'; row: DesignBomRow }>;
}
export interface Simulation {
  differences: SimulationDifference[];
  materials: SimulationMaterialRow[];
  layout: unknown;
  current: SimulationBom;
  draft: SimulationBom;
}
export type SimulationSource = 'bom' | 'case' | 'design';
const path = '/v1/admin/design/bom/rules';
export const listRuleSystems = () =>
  requestClient.get<RuleSystem[]>(`${path}/systems`);

export function ruleApi(productSystem: string) {
  const params = { productSystem };
  const options = { params };
  return {
    initialize: () => requestClient.post(`${path}/initialize`, {}, options),
    current: () => requestClient.get<DesignBomRuleVersion>(path, options),
    draft: () => requestClient.get<null | RuleDraft>(`${path}/draft`, options),
    versions: () =>
      requestClient.get<DesignBomRuleVersion[]>(`${path}/versions`, options),
    version: (version: number) =>
      requestClient.get<DesignBomRuleVersion>(
        `${path}/versions/${version}`,
        options,
      ),
    restore: (version: number, lock: RuleLock) =>
      requestClient.post<RuleDraft>(
        `${path}/versions/${version}/restore`,
        lock,
        options,
      ),
    save: (body: Pick<RuleDraft, 'description' | 'settings'> & RuleLock) =>
      requestClient.put<RuleDraft>(`${path}/draft`, body, options),
    discard: (lock: RuleLock) =>
      requestClient.delete<boolean>(`${path}/draft`, {
        params: { ...params, ...lock },
      }),
    validate: (lock: RuleLock) =>
      requestClient.post<ValidationResult & { reviewToken: string }>(
        `${path}/validate`,
        lock,
        options,
      ),
    publish: (lock: RuleLock, reviewToken: string) =>
      requestClient.post<DesignBomRuleVersion>(
        `${path}/publish`,
        { ...lock, confirmed: true, reviewToken },
        options,
      ),
    simulate: (lock: RuleLock, source: SimulationSource, id: string) =>
      requestClient.post<Simulation>(
        `${path}/simulate`,
        { ...lock, source, id },
        options,
      ),
  };
}
