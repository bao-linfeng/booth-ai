import { API_BASE_URL, apiFetch, getVisitorId, handleUnauthorized } from '@/lib/api-client'
import { appLocale } from '@/plugins/i18n'
import { useAuthStore } from '@/stores/auth'
async function unwrap<T>(request: Promise<{ code: number; data: T }>): Promise<T> {
  const response = await request
  if (response.code !== 0) throw new Error('FS62 request unavailable')
  return response.data
}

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

export interface BoothPlanPart {
  name: string
  x: number
  y: number
  width: number
  depth: number
  lengthMm?: number | null
}

export interface BoothPlan {
  summary: string
  checks: string[]
  entrance: 'bottom' | 'top' | 'left' | 'right' | 'unknown'
  walls: BoothPlanPart[]
  fixtures: BoothPlanPart[]
  storageRooms: BoothPlanPart[]
  topStructures: {
    name: string
    kind: 'wall_arch'
    hostWall: number
    spanMm: 496 | 992
    reachMm: number
    offsetMm: number
    direction: 'front' | 'back' | 'left' | 'right' | 'unknown'
  }[]
}

export function getBoothDesignCapabilities() {
  return unwrap(apiFetch<{ code: number; data: { mode: 'generated'; liveGenerationAvailable: boolean; planGenerationAvailable: boolean; unitCredits: number | null; limits: Record<string, number> } }>(
    '/api/v1/client/booth-designs/capabilities',
  ))
}

export function uploadConceptReference(file: File) {
  const body = new FormData()
  body.append('file', file)
  return unwrap(apiFetch<{ code: number; data: { assetId: string; previewUrl: string; width: number; height: number } }>(
    '/api/v1/client/booth-designs/concept-assets',
    { method: 'POST', body, timeout: 120_000 },
  ))
}

export function submitConceptJob(requestKey: string, input: ConceptInput) {
  return unwrap(apiFetch<{ code: number; data: { jobId: string; reusedRequest: boolean } }>(
    '/api/v1/client/booth-designs/concept-jobs',
    { method: 'POST', body: { requestKey, input } },
  ))
}

export function getConceptJob(jobId: string) {
  return unwrap(apiFetch<{ code: number; data: ConceptJob }>(`/api/v1/client/booth-designs/concept-jobs/${jobId}`))
}

export function listConceptJobs() {
  return unwrap(apiFetch<{ code: number; data: ConceptJob[] }>('/api/v1/client/booth-designs/concept-jobs'))
}

export function selectConceptResult(jobId: string, round: number, index: number) {
  return unwrap(apiFetch<{ code: number; data: { jobId: string; round: number; index: number; nextStep: 'client_booth_plan' } }>(
    `/api/v1/client/booth-designs/concept-jobs/${jobId}/selection`,
    { method: 'POST', body: { round, index } },
  ))
}

export function createConceptHandoff(jobId: string, index: number) {
  return unwrap(apiFetch<{ code: number; data: { ticket: string; expiresInSeconds: number } }>(
    `/api/v1/client/booth-designs/concept-jobs/${jobId}/handoff`,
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
  const inner = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, inner.signal]) : inner.signal

  void (async () => {
    const headers = new Headers({
      Accept: 'text/event-stream',
      'X-CS-Visitor': '1',
      'x-visitor-id': getVisitorId(),
      'Accept-Language': appLocale.value === 'zh' ? 'zh-CN' : appLocale.value,
    })
    const token = useAuthStore().token
    if (token) headers.set('Authorization', `Bearer ${token}`)

    try {
      const url = `${API_BASE_URL.replace(/\/+$/, '')}/api/v1/client/booth-designs/concept-jobs/${encodeURIComponent(jobId)}/events`
      const response = await fetch(url, { headers, credentials: 'include', signal })
      if (!response.ok || !response.body) {
        if (response.status === 401) await handleUnauthorized()
        if (!signal.aborted) options.onError?.()
        return
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (true) {
        const { done, value } = await reader.read()
        if (value) buffer += decoder.decode(value, { stream: true })
        if (done) buffer += decoder.decode()
        buffer = buffer.replace(/\r\n/g, '\n')
        let boundary: number
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const message = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          const eventName = message.match(/^event:[ \t]*(.+)$/m)?.[1]?.trim()
          const data = [...message.matchAll(/^data:[ \t]?(.*)$/gm)].map(match => match[1]).join('\n').trim()
          // 心跳事件或空对象 `{}` 不包含有效业务事件类型，直接忽略
          if (!data || eventName === 'ping') continue
          if (eventName && eventName !== 'update') continue
          let parsed: unknown
          try {
            parsed = JSON.parse(data)
          } catch {
            continue
          }
          if (
            !parsed
            || typeof parsed !== 'object'
            || !('type' in parsed)
            || typeof (parsed as { type?: unknown }).type !== 'string'
            || !(parsed as { type: string }).type
          ) {
            continue
          }
          options.onUpdate?.(parsed as ConceptJobSSEEvent)
        }
        if (done) {
          if (!signal.aborted) options.onError?.()
          break
        }
      }
    } catch {
      if (!signal.aborted) options.onError?.()
    }
  })()

  return () => inner.abort()
}

export type BoothPlanInferenceStage = 'loading_images' | 'preparing_model' | 'generating' | 'validating'

export async function inferBoothPlan(
  input: {
  assetIds: string[]
  width: number
  depth: number
  height: number
  storageCorner: string
  },
  options: { signal?: AbortSignal; onProgress?: (stage: BoothPlanInferenceStage) => void } = {},
): Promise<BoothPlan> {
  const headers = new Headers({
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'X-CS-Visitor': '1',
    'x-visitor-id': getVisitorId(),
    'Accept-Language': appLocale.value === 'zh' ? 'zh-CN' : appLocale.value,
  })
  const token = useAuthStore().token
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const response = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/api/v1/client/booth-designs/infer-plan`, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify(input),
    signal: options.signal,
  })
  if (!response.ok) {
    const failure = await response.json().catch(() => null) as { error?: { reason?: string } } | null
    if (response.status === 401) await handleUnauthorized()
    throw Object.assign(new Error('FS62 plan inference failed'), { reason: failure?.error?.reason })
  }
  if (!response.body) throw new Error('FS62 plan inference stream unavailable')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let plan: BoothPlan | undefined
  while (true) {
    const { done, value } = await reader.read()
    buffer += decoder.decode(value, { stream: !done })
    let boundary: number
    while ((boundary = buffer.indexOf('\n\n')) >= 0) {
      const message = buffer.slice(0, boundary)
      buffer = buffer.slice(boundary + 2)
      const event = message.match(/^event: ([^\n]+)/m)?.[1]
      const data = message.match(/^data: (.+)$/m)?.[1]
      if (!event || !data) continue
      const payload = JSON.parse(data) as { stage?: BoothPlanInferenceStage; reason?: string } | BoothPlan
      if (event === 'progress' && 'stage' in payload && payload.stage) options.onProgress?.(payload.stage)
      if (event === 'result') plan = payload as BoothPlan
      if (event === 'error') throw Object.assign(new Error('FS62 plan inference failed'), { reason: (payload as { reason?: string }).reason })
    }
    if (done) break
  }
  if (!plan) throw new Error('FS62 plan inference stream ended without a result')
  return plan
}

// --- Canvas Artwork ---

export type CanvasArtworkDirection = 'back' | 'front' | 'left' | 'right'
export type CanvasArtworkStatus = 'failed' | 'partially_succeeded' | 'pending' | 'queued' | 'running' | 'settling' | 'succeeded'

export interface CanvasArtworkDirectionResult {
  direction: CanvasArtworkDirection
  status: string
  reason: string | null
  width?: number
  height?: number
  byteSize?: number
  filename?: string
  previewUrl?: string
}

export interface CanvasArtworkJob {
  jobId: string
  status: CanvasArtworkStatus
  deliveryStatus: string
  reusedRequest: boolean
  credits: { status: string; reservedCredits: number; heldCredits: number; chargedCredits: number; releasedCredits: number }
  pollAfterMs: null | number
  phase: null | string
  directions: CanvasArtworkDirectionResult[]
  missingDirections: string[]
}

export interface CanvasArtworkOffer {
  id: string
  expiresAt: string
  unitCredits: number
  maxCredits: number
  settlementRule: string
}

export function createCanvasArtworkOffer(prompt: string) {
  return unwrap(apiFetch<{ code: number; data: { available: boolean; offer: CanvasArtworkOffer } }>(
    '/api/v1/client/canvas-artwork-offers',
    { method: 'POST', body: { prompt } },
  ))
}

export function submitCanvasArtworkJob(prompt: string, requestKey: string, offerId: string) {
  return unwrap(apiFetch<{ code: number; data: { jobId: string; status: string; reusedRequest: boolean; pollAfterMs: null | number } }>(
    '/api/v1/client/canvas-artwork-jobs',
    { method: 'POST', body: { prompt, requestKey, offerId } },
  ))
}

export function getCanvasArtworkJob(jobId: string) {
  return unwrap(apiFetch<{ code: number; data: CanvasArtworkJob }>(`/api/v1/client/canvas-artwork-jobs/${encodeURIComponent(jobId)}`))
}

export function listCanvasArtworkJobs() {
  return unwrap(apiFetch<{ code: number; data: { items: { jobId: string; status: string; deliveryStatus: string; createdAt: string; prompt?: string }[] } }>(
    '/api/v1/client/canvas-artwork-jobs',
  ))
}
