import { apiFetch } from '@/lib/api-client'
import type { DesignBomLayout } from './bom'
import type { LayoutBrief, LayoutEntity, GeneratedLayoutDraft, PlanBlock } from '@/features/design/types'
import type { TemplateLayout } from '@/features/design/product-system'

export interface DesignDraft {
  layoutJobId?: string
  backgroundJobId?: string | null
  config: TemplateLayout
  entities: LayoutEntity[]
  brief: LayoutBrief
  checks: string[]
  entrance: GeneratedLayoutDraft['entrance']
  summary: string
  artwork?: Record<string, string>
  faces?: Record<string, { image?: string; title?: string; style?: string; direction?: string }>
  activeFace?: string
  prompt?: string
}

interface DesignSummary {
  designId: string
  productSystemId: string
  productSystemLabel: string
  name: string
  updatedAt: string
  conceptJobId?: string | null
  backgroundJobId?: string | null
}

export interface DesignListItem extends DesignSummary {
  revision: number
  quoteState: 'review_layout' | 'recalculate' | 'ready'
  preview: {
    width: number
    depth: number
    blocks: PlanBlock[]
  } | null
}

export interface Design extends DesignSummary {
  layout: DesignBomLayout | null
  draft: DesignDraft | { plan: import('./layouts').BoothPlan }
}

const base = '/api/v1/client/design/records'

export async function listDesigns(page: number, pageSize = 10) {
  return (await apiFetch<{ data: { items: DesignListItem[]; total: number } }>(`${base}?page=${page}&pageSize=${pageSize}`)).data
}

export async function getDesign(id: string) {
  return (await apiFetch<{ data: Design }>(`${base}/${encodeURIComponent(id)}`)).data
}

export async function archiveDesign({ designId, revision }: DesignListItem) {
  await apiFetch(`${base}/${encodeURIComponent(designId)}/archive`, {
    method: 'POST', body: { expectedRevision: revision },
  })
}
