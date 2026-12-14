import { requestClient } from '#/api/request';

export type Fs62ModelJobStatus =
  | 'failed'
  | 'pending'
  | 'queued'
  | 'running'
  | 'succeeded';

export interface Fs62ModelJob {
  id: string;
  designId: string;
  status: Fs62ModelJobStatus;
  errorCode: null | string;
  createdAt: string;
  completedAt: null | string;
  username?: null | string;
  modelUrl?: null | string;
  previews?: null | Record<string, string>;
  errorMessage?: null | string;
}

export function listFs62ModelJobsApi(params: {
  page: number;
  pageSize: number;
  keyword?: string;
  status?: Fs62ModelJobStatus;
}) {
  return requestClient.get<{
    items: Fs62ModelJob[];
    total: number;
    page: number;
    pageSize: number;
  }>('/v1/admin/fs62-model-jobs', { params });
}

export function getFs62ModelJobApi(id: string) {
  return requestClient.get<Fs62ModelJob>(
    `/v1/admin/fs62-model-jobs/${encodeURIComponent(id)}`,
  );
}
