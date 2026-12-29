import { requestClient } from '#/api/request';

export type DesignModelType = 'full' | 'structure';

export type DesignModelJobStatus =
  | 'failed'
  | 'pending'
  | 'queued'
  | 'running'
  | 'succeeded';

export interface DesignModelJob {
  completedAt: null | string;
  createdAt: string;
  designId: string;
  errorCode: null | string;
  errorMessage?: null | string;
  id: string;
  modelUrl?: null | string;
  previews?: null | Record<string, string>;
  resourcesChanged?: boolean | null;
  resourceVersion?: null | string;
  sourceHash?: string;
  status: DesignModelJobStatus;
  modelType?: DesignModelType;
  username?: null | string;
}

export function listDesignModelJobsApi(params: {
  designId?: string;
  modelJobId?: string;
  page: number;
  pageSize: number;
  status?: DesignModelJobStatus;
  modelType?: DesignModelType;
  username?: string;
}) {
  return requestClient.get<{
    items: DesignModelJob[];
    page: number;
    pageSize: number;
    total: number;
  }>('/v1/admin/design/model-jobs', { params });
}

export function getDesignModelJobApi(modelJobId: string) {
  return requestClient.get<DesignModelJob>(
    `/v1/admin/design/model-jobs/${encodeURIComponent(modelJobId)}`,
  );
}
