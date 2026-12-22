import { requestClient } from '#/api/request';

const canvasTemplatesPath = '/v1/admin/design/canvas-templates';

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
  enabled?: boolean;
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
  return requestClient.get<PageResult<CanvasTemplate>>(canvasTemplatesPath, {
    params: query,
  });
}

export function getCanvasTemplateApi(id: string) {
  return requestClient.get<CanvasTemplate>(
    `${canvasTemplatesPath}/${encodeURIComponent(id)}`,
  );
}

export function createCanvasTemplateApi(input: CreateTemplateInput) {
  return requestClient.post<CanvasTemplate>(canvasTemplatesPath, input);
}

export function updateCanvasTemplateApi(
  id: string,
  input: UpdateTemplateInput,
) {
  return requestClient.request<CanvasTemplate>(
    `${canvasTemplatesPath}/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      data: input,
    },
  );
}
