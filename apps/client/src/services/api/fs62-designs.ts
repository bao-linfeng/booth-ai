import { apiFetch } from '@/lib/api-client'
import type { Fs62BomLayout } from './fs62-bom'
import type { LayoutBrief, LayoutEntity, GeneratedLayoutDraft } from '@/features/fs62-layout/types'
import type { TemplateLayout } from '@/features/fs62-layout/bom-layout'

export interface DesignDraft {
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
  name: string
  updatedAt: string
  conceptJobId?: string | null
  artworkJobId?: string | null
}

export interface Design extends DesignSummary {
  layout: Fs62BomLayout
  draft: DesignDraft
}

const base = '/api/v1/client/fs62-designs'

export async function listDesigns(page: number) {
  return (await apiFetch<{ data: { items: DesignSummary[]; total: number } }>(`${base}?page=${page}&pageSize=10`)).data
}

export async function getDesign(id: string) {
  return (await apiFetch<{ data: Design }>(`${base}/${encodeURIComponent(id)}`)).data
}

export async function saveDesign(id: string, body: Omit<Design, 'designId' | 'updatedAt'>) {
  return (await apiFetch<{ data: { updatedAt: string } }>(`${base}/${encodeURIComponent(id)}`, { method: 'PUT', body })).data
}
