import { apiFetch } from '@/lib/api-client'
import { watchDesignUpdates } from './watch-design-updates'
import { unwrap } from './unwrap'

export interface ConceptInput {
  area: number
  height: number
  description: string
  round?: number
  width?: number
  depth?: number
  referenceAssetId?: string
}

export interface ConceptResult {
  index: number
  imageUrl: string
  theme: string
}

export type ConceptDirectionStatus = 'pending' | 'submitting' | 'generated' | 'succeeded' | 'failed'

export interface ConceptDirection {
  index: number
  status: ConceptDirectionStatus
  reason: string | null
  imageUrl: string | null
  theme: string | null
}

export interface ConceptJob {
  jobId: string
  status: 'pending' | 'queued' | 'running' | 'settling' | 'succeeded' | 'partially_succeeded' | 'failed'
  mode: 'generated'
  input: ConceptInput
  directions: ConceptDirection[]
  results: ConceptResult[]
  selected: null | { round: number; index: number }
  selectedAssetId: string | null
  createdAt: string
  completedAt: string | null
}

export function getBoothDesignCapabilities() {
  return unwrap(apiFetch<{ code: number; data: { mode: 'generated'; liveGenerationAvailable: boolean; planGenerationAvailable: boolean; unitCredits: number | null; limits: Record<string, number> } }>(
    '/api/v1/client/design/capabilities',
  ))
}

export function uploadConceptReference(file: File) {
  const body = new FormData()
  body.append('file', file)
  return unwrap(apiFetch<{ code: number; data: { assetId: string; previewUrl: string; width: number; height: number } }>(
    '/api/v1/client/design/concept-assets',
    { method: 'POST', body, timeout: 120_000 },
  ))
}

export function submitConceptJob(requestKey: string, input: ConceptInput) {
  return unwrap(apiFetch<{ code: number; data: { jobId: string; reusedRequest: boolean } }>(
    '/api/v1/client/design/concept-jobs',
    { method: 'POST', body: { requestKey, input } },
  ))
}

export function getConceptJob(jobId: string) {
  return unwrap(apiFetch<{ code: number; data: ConceptJob }>(`/api/v1/client/design/concept-jobs/${jobId}`))
}

export function listConceptJobs() {
  return unwrap(apiFetch<{ code: number; data: ConceptJob[] }>('/api/v1/client/design/concept-jobs'))
}

export function selectConceptResult(jobId: string, round: number, index: number) {
  return unwrap(apiFetch<{ code: number; data: { jobId: string; round: number; index: number; nextStep: 'client_booth_plan' } }>(
    `/api/v1/client/design/concept-jobs/${jobId}/selection`,
    { method: 'POST', body: { round, index } },
  ))
}

export function createConceptHandoff(jobId: string, index: number) {
  return unwrap(apiFetch<{ code: number; data: { ticket: string; expiresInSeconds: number } }>(
    `/api/v1/client/design/concept-jobs/${jobId}/handoff`,
    { method: 'POST', body: { index } },
  ))
}

/** SSE 事件联合类型：snapshot 是连接建立后的完整快照，其余为增量更新 */
export type ConceptJobSSEEvent =
  | ({ type: 'snapshot' } & ConceptJob)
  | { type: 'status_changed'; status: string }
  | { type: 'direction_updated'; direction: { index: number; status: string; reason: string | null } }
  | { type: 'settled'; status: string; results: Array<{ ordinal: number }> }

/**
 * 用 SSE 订阅概念方案任务进度。
 * 返回取消订阅函数。
 */
export function watchConceptJob(
  jobId: string,
  options: {
    signal?: AbortSignal
    onUpdate?: (event: ConceptJobSSEEvent) => void
    onError?: () => void
  } = {},
): () => void {
  return watchDesignUpdates(`/api/v1/client/design/concept-jobs/${encodeURIComponent(jobId)}/events`, {
    ...options,
    onUpdate(event) {
      if ('type' in event && typeof event.type === 'string' && event.type) options.onUpdate?.(event as ConceptJobSSEEvent)
    },
  })
}
