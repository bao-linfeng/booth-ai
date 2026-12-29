import type { DesignBom } from '../bom/types.js';
import type { DesignRenderer } from '../models/types.js';

export type LayoutSnapshot = Record<string, unknown>;

export interface RuleIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  path?: string;
  params?: Record<string, unknown>;
  ruleId?: string;
  sku?: string;
  sourceId?: string;
}
export interface ValidationResult {
  errors: RuleIssue[];
  warnings: RuleIssue[];
}
export interface StandardCase {
  id: string;
  name: string;
  layout: LayoutSnapshot;
  expectedErrorCodes?: readonly string[];
}
export interface BomCalculationInput {
  productSystemId: string;
  productSystemCode: string;
  layout: LayoutSnapshot;
  version: number;
  geometry?: unknown;
  materials?: unknown;
  geometryVersion?: string;
}
export type BomResult = DesignBom & { issues: RuleIssue[]; engineVersion: string; metrics?: Record<string, number> };
export interface ParsedBomRules {
  validate(): ValidationResult;
  calculate(input: BomCalculationInput): BomResult;
  materialReferences?(): readonly { sku: string; unit: string; path: string }[];
  extractReferencedSkus(): readonly string[];
  serialize(): unknown;
}
export interface BomRuleProvider {
  readonly engineVersion: string;
  readonly schemaVersion: number;
  readonly settingsSchema: object;
  getDefaultSettings(): unknown;
  getStandardCases(): readonly StandardCase[];
  parseSettings(raw: unknown, schemaVersion: number): ParsedBomRules;
}
export interface ProductSystemProvider {
  readonly code: string;
  readonly dictionaryValues: readonly string[];
  readonly validateLayout?: (layout: unknown) => void;
  readonly bomRules?: BomRuleProvider;
  readonly renderer?: DesignRenderer;
}
export interface ProductSystemContext {
  readonly id: string;
  readonly code: string;
  readonly provider: ProductSystemProvider;
}
