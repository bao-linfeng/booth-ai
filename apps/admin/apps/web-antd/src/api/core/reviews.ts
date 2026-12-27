import { requestClient } from '#/api/request';

interface RenderReviewTarget {
  assetId: string;
  assetRevision: number;
  versionId: string;
  type: 'drawing' | 'mask';
  renderingVersionId: null | string;
}

export interface RenderReview extends RenderReviewTarget {
  coverage: null | number;
  generated: boolean;
  decision: 'pass' | 'reject' | null;
  notes: null | string;
  adminId: null | string;
  adminName: null | string;
  createdAt: null | string;
}

export interface RenderReviews {
  enabled: boolean;
  items: RenderReview[];
  history: RenderReview[];
}

const renderReviewsUrl = (code: string) =>
  `/v1/admin/schemes/${encodeURIComponent(code)}/render-reviews`;

export function getRenderReviewsApi(code: string) {
  return requestClient.get<RenderReviews>(renderReviewsUrl(code));
}

export function createRenderReviewApi(
  code: string,
  input: RenderReviewTarget & {
    decision: 'pass' | 'reject';
    notes: null | string;
  },
) {
  return requestClient.post<{ ok: true }>(renderReviewsUrl(code), input);
}

// 类型定义
export interface ReadinessAssets {
  model: { count: number; verified: boolean };
  checklist: { count: number; verified: boolean };
  rendering: { count: number };
  mask: { count: number };
  drawing: { count: number };
  artwork: { count: number };
}

export interface ReadinessResult {
  schemeCode: string;
  schemeRevision: number;
  publishStatus: string;
  verificationStatus: string;
  assets: ReadinessAssets;
  /** 全部阻断项（含审核类） */
  blockers: string[];
  /** 不含审核类的内容阻断项；非空时不能提交整体审核通过 */
  coreBlockers: string[];
  /** 内容和审核均通过，且方案未发布 */
  canPublish: boolean;
  /** 内容和审核均通过，且方案已发布（在线可被匹配） */
  canSelect: boolean;
}

export interface ReviewRecord {
  id: string;
  schemeId: string;
  requestKey: string;
  schemeRevision: number;
  phase: 'asset_verification' | 'overall';
  decision: 'pass' | 'reject';
  checks: Record<string, boolean>;
  notes: null | string;
  adminId: null | string;
  createdAt: string;
}

export interface PublishedScheme {
  id: string;
  code: string;
  revision: number;
  publishStatus: string;
  verificationStatus: string;
  updatedAt: string;
}

// API-042: 就绪检查
export async function getSchemeReadinessApi(schemeCode: string) {
  return requestClient.get<ReadinessResult>(
    `/v1/admin/schemes/${encodeURIComponent(schemeCode)}/readiness`,
  );
}

// API-043: 创建审核记录
export async function createSchemeReviewApi(
  schemeCode: string,
  params: {
    requestKey: string;
    schemeRevision: number;
    phase: 'asset_verification' | 'overall';
    decision: 'pass' | 'reject';
    checks: Record<string, boolean>;
    notes?: null | string;
  },
) {
  return requestClient.post<ReviewRecord>(
    `/v1/admin/schemes/${encodeURIComponent(schemeCode)}/reviews`,
    params,
  );
}

// API-044: 发布
export async function publishSchemeApi(
  schemeCode: string,
  schemeRevision: number,
) {
  return requestClient.post<PublishedScheme>(
    `/v1/admin/schemes/${encodeURIComponent(schemeCode)}/publish`,
    { schemeRevision },
  );
}

// API-045: 下架
export async function unpublishSchemeApi(
  schemeCode: string,
  schemeRevision: number,
  reason?: string,
) {
  return requestClient.post<PublishedScheme>(
    `/v1/admin/schemes/${encodeURIComponent(schemeCode)}/unpublish`,
    { schemeRevision, reason },
  );
}
