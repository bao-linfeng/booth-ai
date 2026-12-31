import { requestClient } from '#/api/request';

export interface SchemeAssetCounts {
  checklist: number;
  model: number;
  rendering: number;
  mask: number;
  drawing: number;
  artwork: number;
}

export interface SchemeLatestReview {
  schemeRevision: number;
  phase: 'asset_verification' | 'overall';
  decision: 'pass' | 'reject';
  notes: null | string;
  createdAt: string;
}

export interface SchemeRecord {
  id: string;
  code: string;
  name: string;
  parentCode: null | string;
  lengthMm: null | number;
  widthMm: null | number;
  heightMm: null | number;
  areaM2: null | string;
  openingCount: null | number;
  productSystemId: null | string;
  styleId: null | string;
  industryIds: string[];
  budgetTierId: null | string;
  zoneIds: string[];
  featureIds: string[];
  description: null | string;
  keywords: null | string[];
  source: null | string;
  visualTheme: null | string;
  publishStatus: 'draft' | 'published' | 'unpublished';
  verificationStatus: 'failed' | 'unverified' | 'verified';
  notes: null | string;
  archived?: boolean;
  editRevision: number;
  createdAt: string;
  updatedAt: string;
}

export type SchemeQuickFilter =
  | 'all'
  | 'draft'
  | 'published'
  | 'ready'
  | 'rejected'
  | 'resources'
  | 'review'
  | 'verify';
export type SchemeProgress =
  | 'abnormal'
  | 'exception'
  | 'import'
  | 'info'
  | 'published'
  | 'ready'
  | 'rejected'
  | 'resources'
  | 'review'
  | 'unpublished'
  | 'verify';
export type SchemeBomStatus =
  | 'missing'
  | 'pending_verification'
  | 'rejected'
  | 'verified';

export interface SchemeListRow extends SchemeRecord {
  designTemplate?: null | {
    status: 'confirmed' | 'incompatible' | 'pending';
    schemeRevision: number;
    sourceDesignId: null | string;
    sourceDesignRevision: number;
    revision: number;
    schemaVersion: number;
    contentHash: string;
    createdBy: string;
    createdAt: string;
    mode: 'full' | 'structure';
  };
  coverUrl: null | string;
  coverFailed: boolean;
  maintenanceStatus: null | SchemeProgress;
  blockerCount: null | number;
  blockers: null | string[];
  canPublish: boolean | null;
  canSelect: boolean | null;
  bomStatus: null | SchemeBomStatus;
  assetCounts: null | Partial<SchemeAssetCounts>;
  latestReview: null | SchemeLatestReview;
  lastUnpublishReason: null | string;
}

export interface SchemeListParams {
  archived?: boolean;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
  minAreaM2?: number;
  maxAreaM2?: number;
  missingAsset?: keyof SchemeAssetCounts;
  maintenanceStatus?: SchemeProgress;
  bomStatus?: SchemeBomStatus;
  canPublish?: boolean;
  quickFilter?: SchemeQuickFilter;
  createdFrom?: string;
  createdTo?: string;
  updatedFrom?: string;
  updatedTo?: string;
  page?: number;
  pageSize?: number;
  /** 编号或名称包含该关键词 */
  keyword?: string;
  code?: string;
  name?: string;
  styleId?: string;
  industryId?: string;
  productSystemId?: string;
  publishStatus?: string;
  verificationStatus?: string;
  openingCount?: number;
  budgetTierId?: string;
  zoneIds?: string[];
  featureIds?: string[];
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface SchemeListResult {
  counts: Partial<Record<SchemeQuickFilter, number>>;
  data: SchemeListRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreateSchemeInput {
  code: string;
  name: string;
  parentCode?: null | string;
  description?: null | string;
  lengthMm?: null | number;
  widthMm?: null | number;
  heightMm?: null | number;
  areaM2?: null | number;
  openingCount?: null | number;
  productSystemId?: null | string;
  styleId?: null | string;
  industryIds?: string[];
  budgetTierId?: null | string;
  keywords?: string[];
  notes?: null | string;
  zoneIds?: string[];
  featureIds?: string[];
  source?: null | string;
}

export interface UpdateSchemeInput extends Partial<
  Omit<CreateSchemeInput, 'code'>
> {
  editRevision: number;
}

export type SchemeOptionsResult = Record<
  string,
  { id: string; label: string; itemValue: string }[]
>;

export async function getSchemeListApi(params?: SchemeListParams) {
  return requestClient.get<SchemeListResult>('/v1/admin/schemes', {
    params,
    paramsSerializer: 'repeat',
  });
}

export async function getSchemeDetailApi(code: string) {
  return requestClient.get<SchemeListRow>(
    `/v1/admin/schemes/${encodeURIComponent(code)}`,
  );
}

export function confirmDesignTemplateApi(
  code: string,
  data: { expectedSchemeRevision: number; expectedTemplateRevision: number },
) {
  return requestClient.post<{ confirmed: true }>(
    `/v1/admin/schemes/${encodeURIComponent(code)}/design-template/confirm`,
    data,
  );
}

export async function createSchemeApi(data: CreateSchemeInput) {
  return requestClient.post<SchemeRecord>('/v1/admin/schemes', data);
}

export async function updateSchemeApi(code: string, data: UpdateSchemeInput) {
  return requestClient.request<SchemeRecord>(
    `/v1/admin/schemes/${encodeURIComponent(code)}`,
    {
      method: 'PUT',
      data,
    },
  );
}

export async function getSchemeOptionsApi() {
  return requestClient.get<SchemeOptionsResult>('/v1/admin/schemes/options');
}

export interface SchemeDeletionImpact {
  canDelete: boolean;
  published: boolean;
  previouslyPublished: boolean;
  assets: number;
  uploads: number;
  boms: number;
  bomImports: number;
  reviews: number;
  children: number;
  projects: number;
  generationJobs: number;
  matches: number;
  conversations: number;
}

export function getSchemeDeletionImpactApi(code: string) {
  return requestClient.get<SchemeDeletionImpact>(
    `/v1/admin/schemes/${encodeURIComponent(code)}/deletion-impact`,
  );
}

export async function deleteSchemeApi(code: string) {
  return requestClient.delete<null>(
    `/v1/admin/schemes/${encodeURIComponent(code)}`,
  );
}

/** 预览行解析后的关键字段（尺寸为毫米，字典字段为条目 id，对应标签见 dictionaryLabels）。 */
export interface ImportPreviewRowData {
  parentCode: null | string;
  lengthMm: null | number;
  widthMm: null | number;
  heightMm: null | number;
  areaM2: null | number;
  openingCount: null | number;
}

export type ImportDictionaryField =
  | 'budgetTierId'
  | 'featureIds'
  | 'industryIds'
  | 'productSystemId'
  | 'styleId'
  | 'zoneIds';

/** 导入覆盖可写入的方案字段 */
export type ImportChangedField =
  | 'areaM2'
  | 'budgetTierId'
  | 'description'
  | 'featureIds'
  | 'heightMm'
  | 'industryIds'
  | 'keywords'
  | 'lengthMm'
  | 'name'
  | 'notes'
  | 'openingCount'
  | 'parentCode'
  | 'productSystemId'
  | 'styleId'
  | 'widthMm'
  | 'zoneIds';

/** rowId 在单次导入内唯一；sheetName + rowNumber 定位原文件中的工作表与行。 */
export interface ImportPreviewRow {
  rowId: number;
  sheetName: string;
  rowNumber: number;
  code: string;
  name: string;
  /** duplicate：已存在且有变更；unchanged：已存在且与当前方案一致，提交时不写入 */
  status: 'duplicate' | 'error' | 'unchanged' | 'valid';
  reason?: string;
  data?: ImportPreviewRowData;
  dictionaryLabels?: Partial<Record<ImportDictionaryField, string[]>>;
  /** 字典中尚不存在、确认导入时将自动新建的条目名称（已包含在 dictionaryLabels 中） */
  newDictionaryLabels?: Partial<Record<ImportDictionaryField, string[]>>;
  /** 仅已存在的方案：当前是否已发布，文件相对当前方案变化的字段及其中将被清空的字段 */
  published?: boolean;
  changedFields?: ImportChangedField[];
  clearedFields?: ImportChangedField[];
}

export interface ImportPreviewSummary {
  total: number;
  valid: number;
  duplicate: number;
  unchanged: number;
  error: number;
  skipped: number;
  /** 覆盖更新时将从已发布退回草稿的方案数 */
  unpublish: number;
}

export interface ImportPreviewResult {
  importId: string;
  /** 预览失效时间（ISO 8601），过期后须重新上传预览 */
  expiresAt: string;
  rows: ImportPreviewRow[];
  summary: ImportPreviewSummary;
}

export interface ImportCommitResult {
  created: number;
  updated: number;
  /** 与当前方案一致而未写入的行（旧结果可能缺省） */
  unchanged?: number;
  dictionaryItemsCreated: number;
  failed: {
    code: string;
    reason: string;
    rowId: number;
    rowNumber: number;
    sheetName: string;
  }[];
}

/** 下载与当前解析规则、启用字典一致的方案导入模板 */
export async function downloadImportTemplateApi() {
  return requestClient.get<Blob>('/v1/admin/scheme-imports/template', {
    responseType: 'blob',
    responseReturn: 'body',
  });
}

export async function previewImportApi(file: File, retryOf?: string) {
  const formData = new FormData();
  formData.append('file', file);
  return requestClient.post<ImportPreviewResult>(
    '/v1/admin/scheme-imports',
    formData,
    { params: { retryOf } },
  );
}

export async function commitImportApi(
  importId: string,
  duplicateStrategy: 'skip' | 'update',
) {
  return requestClient.post<ImportCommitResult>(
    `/v1/admin/scheme-imports/${importId}/commit`,
    {
      duplicateStrategy,
    },
  );
}

export interface SchemeEvent {
  action: string;
  adminId: null | string;
  createdAt: string;
  revision: null | number;
  bomRevision: null | number;
  reason: null | string;
}
export function getSchemeHistoryApi(code: string) {
  return requestClient.get<SchemeEvent[]>(
    `/v1/admin/schemes/${encodeURIComponent(code)}/history`,
  );
}
