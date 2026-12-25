import type { RuleIssue } from './bom-rules';

import { requestClient } from '#/api/request';

export interface BomReview {
  confirmedBy: string;
  confirmedAt: string;
  description: string;
  issues: RuleIssue[];
}

export interface DesignBomVersion {
  area: number;
  createdAt: string;
  designId: string;
  fixtures: number;
  frames: number;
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
  'area' | 'bomRuleVersion' | 'fixtures' | 'frames'
> & {
  review?: BomReview | null;
  bom: Pick<DesignBomVersion, 'area' | 'fixtures' | 'frames'> & {
    ruleVersion: number;
    heightMm: number;
    notes: string[];
    issues?: RuleIssue[];
    rows: DesignBomRow[];
  };
  layout: { depth: number; height: number; width: number };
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
