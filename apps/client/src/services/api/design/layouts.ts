import { API_BASE_URL, getVisitorId, handleUnauthorized } from '@/lib/api-client'
import { appLocale } from '@/plugins/i18n'
import { useAuthStore } from '@/stores/auth'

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

  const response = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/api/v1/client/design/layouts/infer`, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify(input),
    signal: options.signal,
  })
  if (!response.ok) {
    const failure = await response.json().catch(() => null) as { error?: { reason?: string } } | null
    if (response.status === 401) await handleUnauthorized()
    throw Object.assign(new Error('Design plan inference failed'), { reason: failure?.error?.reason })
  }
  if (!response.body) throw new Error('Design plan inference stream unavailable')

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
      if (event === 'error') throw Object.assign(new Error('Design plan inference failed'), { reason: (payload as { reason?: string }).reason })
    }
    if (done) break
  }
  if (!plan) throw new Error('Design plan inference stream ended without a result')
  return plan
}
