import { requestClient } from '#/api/request';

export type ArtworkJobStatus =
  | 'failed'
  | 'partially_succeeded'
  | 'pending'
  | 'queued'
  | 'running'
  | 'settling'
  | 'succeeded';
export type ArtworkDirection = 'back' | 'front' | 'left' | 'right';

export interface ArtworkJobSummary {
  jobId: string;
  userId: string;
  userEmail: null | string;
  purpose: string;
  schemeCode: null | string;
  status: ArtworkJobStatus;
  deliveryStatus: string;
  unitCredits: null | number;
  createdAt: string;
  completedAt: null | string;
}

export interface ArtworkJobDirection {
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

export interface ArtworkJobDetail {
  jobId: string;
  userId: string;
  userEmail: null | string;
  schemeCode: null | string;
  prompt: null | string;
  status: ArtworkJobStatus;
  deliveryStatus: string;
  unitCredits: null | number;
  directions: ArtworkJobDirection[];
  referencePreviewUrl: null | string;
  createdAt: string;
  completedAt: null | string;
}

export interface ListArtworkJobsAdminQuery {
  userId?: string;
  status?: ArtworkJobStatus;
  schemeCode?: string;
  purpose?: 'artwork' | 'canvas_artwork';
  page?: number;
  pageSize?: number;
}

export interface PageResult<T> {
  items: T[];
  total: number;
}

export function listArtworkJobsAdminApi(query: ListArtworkJobsAdminQuery = {}) {
  return requestClient.get<PageResult<ArtworkJobSummary>>(
    '/v1/admin/artwork-jobs',
    { params: query },
  );
}

export function getArtworkJobAdminApi(jobId: string) {
  return requestClient.get<ArtworkJobDetail>(
    `/v1/admin/artwork-jobs/${encodeURIComponent(jobId)}`,
  );
}
