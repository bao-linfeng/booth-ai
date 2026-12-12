import { requestClient } from '#/api/request';

export type BoothConceptJobStatus =
  | 'failed'
  | 'partially_succeeded'
  | 'pending'
  | 'queued'
  | 'running'
  | 'settling'
  | 'succeeded';

export interface BoothConceptJob {
  jobId: string;
  userId: string;
  username: string | null;
  nickname: string | null;
  status: string;
  requestedCount: number;
  usableCount: number;
  unitCredits: number | null;
  selectedAssetId: string | null;
  creditIssue: string | null;
  input: {
    area: number;
    height: number;
    hasDescription: boolean;
    hasReference: boolean;
  };
  createdAt: string;
}

export interface BoothConceptJobResult {
  index: number;
  imageUrl: string;
  theme: string;
}

export interface BoothConceptJobDetail {
  jobId: string;
  status: string;
  mode: string;
  input: {
    area: number;
    height: number;
    round?: number;
    description: string;
    width?: number;
    depth?: number;
    referenceAssetId?: string;
  };
  results: BoothConceptJobResult[];
  selected: { round: number; index: number } | null;
  selectedAssetId: string | null;
  createdAt: string;
  completedAt: string | null;
}

export function listBoothConceptJobsApi(params: { limit?: number }) {
  return requestClient.get<BoothConceptJob[]>('/v1/admin/booth-concept-jobs', {
    params,
  });
}

export function getBoothConceptJobDetailApi(jobId: string) {
  return requestClient.get<BoothConceptJobDetail>(`/v1/admin/booth-concept-jobs/${jobId}`);
}
