import { apiFetch } from '@/lib/api-client'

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

export interface ConceptJob {
  jobId: string
  status: 'pending' | 'queued' | 'running' | 'settling' | 'succeeded' | 'partially_succeeded' | 'failed'
  mode: 'generated'
  input: ConceptInput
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
}

export interface BoothPlan {
  summary: string
  checks: string[]
  entrance: 'bottom' | 'top' | 'left' | 'right' | 'unknown'
  walls: BoothPlanPart[]
  fixtures: BoothPlanPart[]
  storageRooms: BoothPlanPart[]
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

export function inferBoothPlan(input: {
  assetIds: string[]
  width: number
  depth: number
  height: number
  storageCorner: string
}) {
  return unwrap(apiFetch<{ code: number; data: BoothPlan }>('/api/v1/client/booth-designs/infer-plan', {
    method: 'POST',
    body: input,
    timeout: 180_000,
  }))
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
  return unwrap(apiFetch<{ code: number; data: CanvasArtworkJob }>(`/api/v1/client/canvas-artwork-jobs/${jobId}`))
}

export function listCanvasArtworkJobs() {
  return unwrap(apiFetch<{ code: number; data: { items: { jobId: string; status: string; deliveryStatus: string; createdAt: string }[] } }>(
    '/api/v1/client/canvas-artwork-jobs',
  ))
}
