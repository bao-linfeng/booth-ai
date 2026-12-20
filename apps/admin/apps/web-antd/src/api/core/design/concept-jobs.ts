import { requestClient } from '#/api/request';

export type DesignConceptJobStatus =
  | 'failed'
  | 'partially_succeeded'
  | 'pending'
  | 'queued'
  | 'running'
  | 'settling'
  | 'succeeded';

export interface DesignConceptJob {
  jobId: string;
  userId: string;
  username: null | string;
  nickname: null | string;
  status: string;
  requestedCount: number;
  usableCount: number;
  unitCredits: null | number;
  selectedAssetId: null | string;
  creditIssue: null | string;
  input: {
    area: number;
    height: number;
    hasDescription: boolean;
    hasReference: boolean;
  };
  createdAt: string;
}

export interface DesignConceptJobResult {
  index: number;
  imageUrl: string;
  theme: string;
}

export interface DesignConceptJobDetail {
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
  results: DesignConceptJobResult[];
  selected: null | { round: number; index: number };
  selectedAssetId: null | string;
  createdAt: string;
  completedAt: null | string;
}

export function listDesignConceptJobsApi(params: { limit?: number }) {
  return requestClient.get<DesignConceptJob[]>(
    '/v1/admin/design/concept-jobs',
    {
      params,
    },
  );
}

export function getDesignConceptJobDetailApi(conceptJobId: string) {
  return requestClient.get<DesignConceptJobDetail>(
    `/v1/admin/design/concept-jobs/${encodeURIComponent(conceptJobId)}`,
  );
}
