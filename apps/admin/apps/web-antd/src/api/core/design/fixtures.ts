import { requestClient } from '#/api/request';

const base = '/v1/admin/design/fixtures';

export interface FixtureModel {
  id: string;
  groupName: string;
  kind: 'counter' | 'display' | 'meeting' | 'other';
  name: string;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  publisher?: string;
  license?: string;
  sku?: string;
  thumbnailKey?: string;
  thumbnailUrl?: string;
  blendKey?: string;
  enabled: boolean;
  sortOrder: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateFixtureModelInput {
  id: string;
  groupName: '公司展具' | '通用展具';
  kind: 'counter' | 'display' | 'meeting' | 'other';
  name: string;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  publisher?: string;
  license?: string;
  sku?: string;
}

export interface UpdateFixtureModelInput {
  name?: string;
  widthMm?: number;
  depthMm?: number;
  heightMm?: number;
  publisher?: null | string;
  license?: null | string;
  sku?: null | string;
  enabled?: boolean;
  sortOrder?: number;
  expectedRevision: number;
}

export function listFixtureModelsApi(
  query: {
    enabled?: boolean;
    groupName?: '公司展具' | '通用展具';
    page?: number;
    pageSize?: number;
  } = {},
) {
  return requestClient.get<{ items: FixtureModel[]; total: number }>(base, {
    params: query,
  });
}

export function getFixtureModelApi(id: string) {
  return requestClient.get<FixtureModel>(`${base}/${encodeURIComponent(id)}`);
}

export function createFixtureModelApi(input: CreateFixtureModelInput) {
  return requestClient.post<FixtureModel>(base, input);
}

export function updateFixtureModelApi(
  id: string,
  input: UpdateFixtureModelInput,
) {
  return requestClient.request<FixtureModel>(
    `${base}/${encodeURIComponent(id)}`,
    { method: 'PATCH', data: input },
  );
}

export function deleteFixtureModelApi(id: string) {
  return requestClient.delete<{ id: string }>(
    `${base}/${encodeURIComponent(id)}`,
  );
}

export function uploadThumbnailApi(id: string, file: File) {
  const form = new FormData();
  form.append('file', file);
  return requestClient.request<FixtureModel>(
    `${base}/${encodeURIComponent(id)}/thumbnail`,
    { method: 'PUT', data: form, headers: {} },
  );
}

export function uploadBlendApi(id: string, file: File) {
  const form = new FormData();
  form.append('file', file);
  return requestClient.request<FixtureModel>(
    `${base}/${encodeURIComponent(id)}/blend`,
    { method: 'PUT', data: form, headers: {} },
  );
}
