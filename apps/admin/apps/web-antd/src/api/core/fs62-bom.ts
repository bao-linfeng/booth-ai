import { requestClient } from '#/api/request';

export interface Fs62BomVersion {
  area: number;
  createdAt: string;
  designId: string;
  fixtures: number;
  frames: number;
  id: string;
  name: string;
  revision: number;
  ruleVersion: number;
  username: string;
}

export interface Fs62BomRow {
  group: string;
  location: string;
  name: string;
  qty: number;
  sku: string;
  spec: string;
  unit: string;
}

export type Fs62BomDetail = Omit<
  Fs62BomVersion,
  'area' | 'fixtures' | 'frames' | 'ruleVersion'
> & {
  bom: Pick<Fs62BomVersion, 'area' | 'fixtures' | 'frames' | 'ruleVersion'> & {
    heightMm: number;
    notes: string[];
    rows: Fs62BomRow[];
  };
  layout: { depth: number; height: number; width: number };
};

const base = '/v1/admin/booth-designs/bom/versions';

export function listFs62BomVersionsApi(params: {
  designId?: string;
  keyword?: string;
  page: number;
  pageSize: number;
}) {
  return requestClient.get<{ items: Fs62BomVersion[]; total: number }>(base, {
    params,
  });
}

export function getFs62BomVersionApi(id: string) {
  return requestClient.get<Fs62BomDetail>(`${base}/${encodeURIComponent(id)}`);
}

export function downloadFs62BomVersionApi(id: string) {
  return requestClient.get<Blob>(`${base}/${encodeURIComponent(id)}/xlsx`, {
    responseType: 'blob',
    responseReturn: 'body',
  });
}
