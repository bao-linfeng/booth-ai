import { API_BASE_URL, apiFetch, getVisitorId, handleUnauthorized } from '@/lib/api-client'
import { appLocale } from '@/plugins/i18n'
import { useAuthStore } from '@/stores/auth'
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
  const inner = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, inner.signal]) : inner.signal

  // 首次快照和后续 30 秒心跳都需要超时保护，避免代理静默断流。
  let timeout: ReturnType<typeof setTimeout> | undefined
  function watchSilence(delay: number) {
    clearTimeout(timeout)
    timeout = setTimeout(() => {
      inner.abort()
      options.onError?.()
    }, delay)
  }
  if (signal.aborted) return () => {}
  watchSilence(10_000)
  signal.addEventListener('abort', () => clearTimeout(timeout), { once: true })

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
      const url = `${API_BASE_URL.replace(/\/+$/, '')}/api/v1/client/design/concept-jobs/${encodeURIComponent(jobId)}/events`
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
        if (signal.aborted) return
        if (value) {
          watchSilence(75_000)
          buffer += decoder.decode(value, { stream: true })
        }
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
    } finally {
      clearTimeout(timeout)
    }
  })()

  return () => inner.abort()
}
