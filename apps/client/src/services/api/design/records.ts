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

interface DesignListItem extends DesignSummary {
  preview: {
    width: number
    depth: number
    blocks: PlanBlock[]
  } | null
}

export interface Design extends DesignSummary {
  layout: DesignBomLayout
  draft: DesignDraft
}

const base = '/api/v1/client/design/records'

export async function listDesigns(page: number, pageSize = 10) {
  return (await apiFetch<{ data: { items: DesignListItem[]; total: number } }>(`${base}?page=${page}&pageSize=${pageSize}`)).data
}

export async function getDesign(id: string) {
  return (await apiFetch<{ data: Design }>(`${base}/${encodeURIComponent(id)}`)).data
}

export async function saveDesign(id: string, body: Omit<Design, 'designId' | 'updatedAt' | 'productSystemId' | 'productSystemLabel'>) {
  return (await apiFetch<{ data: { updatedAt: string } }>(`${base}/${encodeURIComponent(id)}`, { method: 'PUT', body })).data
}
