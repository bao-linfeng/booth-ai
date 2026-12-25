import type { RuleIssue } from '../product-systems/types.js';

export interface BomReview {
  confirmedBy: string;
  confirmedAt: Date;
  issues: RuleIssue[];
  description: string;
}

export type BomRow = {
  group: string;
  name: string;
  sku: string;
  spec: string;
  qty: number;
  unit: string;
  location: string;
  basis?: { rule: string; location: string; formula: string; qty: number }[];
};

export interface DesignBom {
  issues?: RuleIssue[];
  engineVersion?: string;
  metrics?: Record<string, number>;
  ruleVersion: number;
  rows: BomRow[];
  notes?: string[];
  frames?: number;
  columns?: number;
  fixtures?: number;
  doors?: number;
  walls?: number;
  arches?: number;
  area?: number;
  heightMm?: number;
}
