import { requestClient } from '#/api/request';

export type Fs62ModelJobStatus =
  | 'failed'
  | 'pending'
  | 'queued'
  | 'running'
  | 'succeeded';

export interface Fs62ModelJob {
  completedAt: null | string;
  createdAt: string;
  designId: string;
  errorCode: null | string;
  errorMessage?: null | string;
  id: string;
  modelUrl?: null | string;
  previews?: null | Record<string, string>;
  sourceHash?: string;
  status: Fs62ModelJobStatus;
  structureOnly?: boolean;
  username?: null | string;
}

export function listFs62ModelJobsApi(params: {
  designId?: string;
  jobId?: string;
  page: number;
  pageSize: number;
  status?: Fs62ModelJobStatus;
  structureOnly?: boolean;
  username?: string;
}) {
  return requestClient.get<{
    items: Fs62ModelJob[];
    page: number;
    pageSize: number;
    total: number;
  }>('/v1/admin/fs62-model-jobs', { params });
}

export function getFs62ModelJobApi(id: string) {
  return requestClient.get<Fs62ModelJob>(
    `/v1/admin/fs62-model-jobs/${encodeURIComponent(id)}`,
  );
}
