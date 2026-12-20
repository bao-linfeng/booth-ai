import { apiFetch } from '@/lib/api-client'
import { unwrap } from './unwrap'

export type DesignBackgroundDirection = 'back' | 'front' | 'left' | 'right'
export type DesignBackgroundStatus = 'failed' | 'partially_succeeded' | 'pending' | 'queued' | 'running' | 'settling' | 'succeeded'

export interface DesignBackgroundDirectionResult {
  direction: DesignBackgroundDirection
  status: string
  reason: string | null
  width?: number
  height?: number
  byteSize?: number
  filename?: string
  previewUrl?: string
}

export interface DesignBackgroundJob {
  jobId: string
  status: DesignBackgroundStatus
  deliveryStatus: string
  reusedRequest: boolean
  credits: { status: string; reservedCredits: number; heldCredits: number; chargedCredits: number; releasedCredits: number }
  pollAfterMs: null | number
  phase: null | string
  directions: DesignBackgroundDirectionResult[]
  missingDirections: string[]
}

export interface DesignBackgroundOffer {
  id: string
  expiresAt: string
  unitCredits: number
  maxCredits: number
  settlementRule: string
}

export function createDesignBackgroundOffer(prompt: string) {
  return unwrap(apiFetch<{ code: number; data: { available: boolean; offer: DesignBackgroundOffer } }>(
    '/api/v1/client/design/background-offers',
    { method: 'POST', body: { prompt } },
  ))
}

export function submitDesignBackgroundJob(prompt: string, requestKey: string, offerId: string) {
  return unwrap(apiFetch<{ code: number; data: { jobId: string; status: string; reusedRequest: boolean; pollAfterMs: null | number } }>(
    '/api/v1/client/design/background-jobs',
    { method: 'POST', body: { prompt, requestKey, offerId } },
  ))
}

export function getDesignBackgroundJob(jobId: string) {
  return unwrap(apiFetch<{ code: number; data: DesignBackgroundJob }>(`/api/v1/client/design/background-jobs/${encodeURIComponent(jobId)}`))
}

export function listDesignBackgroundJobs() {
  return unwrap(apiFetch<{ code: number; data: { items: { jobId: string; status: string; deliveryStatus: string; createdAt: string; prompt?: string }[] } }>(
    '/api/v1/client/design/background-jobs',
  ))
}
