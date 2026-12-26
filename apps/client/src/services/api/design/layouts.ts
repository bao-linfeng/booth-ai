import { watchDesignUpdates } from './watch-design-updates'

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

export interface LayoutGenerationInput {
  width: number
  depth: number
  height: number
  storageCorner: string
}

export interface LayoutJob {
  jobId: string
  status: 'pending' | 'generating' | 'failed' | 'cancelled' | 'succeeded'
  stage: BoothPlanInferenceStage | null
  reason: string | null
  result: BoothPlan | null
}

export function watchLayoutJob(id: string, jobId: string, onUpdate: (data: Pick<LayoutJob, 'status' | 'stage' | 'reason'>) => void, onError: () => void) {
  return watchDesignUpdates(`/api/v1/client/design/drafts/${encodeURIComponent(id)}/layout-jobs/${encodeURIComponent(jobId)}/events`, {
    headers: { 'X-Design-Browser': '1' },
    onUpdate(event) {
      if ('status' in event && typeof event.status === 'string') onUpdate(event as LayoutJob)
    },
    onError,
  })
}
