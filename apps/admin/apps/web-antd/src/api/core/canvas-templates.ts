import { requestClient } from '#/api/request';

export interface CanvasTemplate {
  id: string;
  key: string;
  name: string;
  description: string;
  paper: string;
  ink: string;
  accent: string;
  marks: string;
  sortOrder: number;
  enabled: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface ListTemplatesQuery {
  enabled?: boolean;
  page?: number;
  pageSize?: number;
}

export interface CreateTemplateInput {
  key: string;
  name: string;
  description?: string;
  paper: string;
  ink: string;
  accent: string;
  marks: string;
  sortOrder?: number;
}

export interface UpdateTemplateInput {
  name?: string;
  description?: string;
  paper?: string;
  ink?: string;
  accent?: string;
  marks?: string;
  sortOrder?: number;
  enabled?: boolean;
  expectedRevision: number;
}

export interface PageResult<T> {
  items: T[];
  total: number;
}

export function listCanvasTemplatesApi(query: ListTemplatesQuery = {}) {
  return requestClient.get<PageResult<CanvasTemplate>>(
    '/v1/admin/canvas-templates',
    { params: query },
  );
}

export function getCanvasTemplateApi(id: string) {
  return requestClient.get<CanvasTemplate>(
    `/v1/admin/canvas-templates/${encodeURIComponent(id)}`,
  );
}

export function createCanvasTemplateApi(input: CreateTemplateInput) {
  return requestClient.post<CanvasTemplate>(
    '/v1/admin/canvas-templates',
    input,
  );
}

export function updateCanvasTemplateApi(
  id: string,
  input: UpdateTemplateInput,
) {
  return requestClient.request<CanvasTemplate>(
    `/v1/admin/canvas-templates/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      data: input,
    },
  );
}
