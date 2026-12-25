import type { RuleIssue } from './bom-rules';

import { requestClient } from '#/api/request';

export interface BomReview {
  confirmedBy: string;
  confirmedAt: string;
  description: string;
  issues: RuleIssue[];
}

export interface DesignBomVersion {
  area: null | number;
  createdAt: string;
  designId: string;
  fixtures: null | number;
  frames: null | number;
  metrics?: null | Record<string, number>;
  id: string;
  name: string;
  revision: number;
  bomRuleVersion: number;
  username: string;
}

export interface DesignBomRow {
  basis?: { formula: string; location: string; qty: number; rule: string }[];
  group: string;
  location: string;
  name: string;
  qty: number;
  sku: string;
  spec: string;
  unit: string;
}

export type DesignBomDetail = Omit<
  DesignBomVersion,
  'area' | 'bomRuleVersion' | 'fixtures' | 'frames' | 'metrics'
> & {
  review?: BomReview | null;
  bom: {
    area?: number;
    fixtures?: number;
    frames?: number;
    ruleVersion: number;
    heightMm?: number;
    metrics?: Record<string, number>;
    notes?: string[];
    issues?: RuleIssue[];
    rows: DesignBomRow[];
  };
  layout: Record<string, unknown> & {
    depth?: number;
    height?: number;
    width?: number;
  };
};

const base = '/v1/admin/design/bom/versions';

export function listDesignBomVersionsApi(params: {
  designId?: string;
  keyword?: string;
  page: number;
  pageSize: number;
  productSystemId?: string;
}) {
  return requestClient.get<{ items: DesignBomVersion[]; total: number }>(base, {
    params,
  });
}

export function getDesignBomVersionApi(bomVersionId: string) {
  return requestClient.get<DesignBomDetail>(
    `${base}/${encodeURIComponent(bomVersionId)}`,
  );
}

export function downloadDesignBomVersionApi(bomVersionId: string) {
  return requestClient.get<Blob>(
    `${base}/${encodeURIComponent(bomVersionId)}/export`,
    {
      responseType: 'blob',
      responseReturn: 'body',
    },
  );
}

export function confirmDesignBomVersionApi(id: string, description: string) {
  return requestClient.post<BomReview>(
    `${base}/${encodeURIComponent(id)}/confirm`,
    { description },
  );
}
