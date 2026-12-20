import { requestClient } from '#/api/request';

export type BackgroundJobStatus =
  | 'failed'
  | 'partially_succeeded'
  | 'pending'
  | 'queued'
  | 'running'
  | 'settling'
  | 'succeeded';
export type ArtworkDirection = 'back' | 'front' | 'left' | 'right';

export interface BackgroundJobSummary {
  jobId: string;
  userId: string;
  userEmail: null | string;
  purpose: string;
  status: BackgroundJobStatus;
  deliveryStatus: string;
  unitCredits: null | number;
  createdAt: string;
  completedAt: null | string;
}

export interface BackgroundJobDirection {
  direction: ArtworkDirection;
  status: string;
  reason: null | string;
  assetId?: string;
  width?: number;
  height?: number;
  byteSize?: number;
  filename?: string;
  previewUrl?: string;
}

export interface BackgroundJobDetail {
  jobId: string;
  userId: string;
  userEmail: null | string;
  prompt: null | string;
  status: BackgroundJobStatus;
  deliveryStatus: string;
  unitCredits: null | number;
  directions: BackgroundJobDirection[];
  referencePreviewUrl: null | string;
  createdAt: string;
  completedAt: null | string;
}

export interface ListBackgroundJobsAdminQuery {
  userId?: string;
  status?: BackgroundJobStatus;
  page?: number;
  pageSize?: number;
}

export interface PageResult<T> {
  items: T[];
  total: number;
}

export function listBackgroundJobsAdminApi(
  query: ListBackgroundJobsAdminQuery = {},
) {
  return requestClient.get<PageResult<BackgroundJobSummary>>(
    '/v1/admin/design/background-jobs',
    { params: query },
  );
}

export function getBackgroundJobAdminApi(backgroundJobId: string) {
  return requestClient.get<BackgroundJobDetail>(
    `/v1/admin/design/background-jobs/${encodeURIComponent(backgroundJobId)}`,
  );
}
