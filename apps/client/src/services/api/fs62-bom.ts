import { apiFetch } from '@/lib/api-client'

interface Located { name: string; x: number; y: number }

export interface Fs62BomLayout {
  width: number
  depth: number
  height: number
  carpet?: 'gray' | 'charcoal' | 'sand'
  outer?: boolean
  brief?: { theme: string; decor: string }
  walls: (Located & { id: string; length: number; thickness: number; angle: number; height?: number; bare?: boolean; arches?: { span: number; reach: number; offset: number }[] })[]
  columns: (Located & { height?: number; angle?: number })[]
  doors: (Located & { height: number; angle?: number })[]
  fixtures: (Located & { width: number; depth: number; height?: number; sku?: string; modelId?: string; kind?: 'counter' | 'display' | 'meeting' | 'other' })[]
  checks?: string[]
}

export interface Fs62BomRow {
  group: string
  name: string
  sku: string
  spec: string
  qty: number
  unit: string
  location: string
}

export interface Fs62Bom {
  ruleVersion: number
  rows: Fs62BomRow[]
  notes: string[]
  frames: number
  columns: number
  fixtures: number
  doors: number
  walls: number
  arches: number
  area: number
  heightMm: number
}

interface SavedBom { id: string; designId: string; revision: number; bom: Fs62Bom }

const base = '/api/v1/client/booth-designs/bom'

export async function previewFs62Bom(layout: Fs62BomLayout, signal: AbortSignal) {
  const response = await apiFetch<{ code: 0; data: Fs62Bom }>(`${base}/preview`, { method: 'POST', body: { layout }, signal })
  return response.data
}

export async function saveFs62BomVersion(designId: string, name: string, layout: Fs62BomLayout) {
  const response = await apiFetch<{ code: 0; data: SavedBom }>(`${base}/versions`, { method: 'POST', body: { designId, name, layout } })
  return response.data
}

export function fs62BomDesignId(draftKey: string, owner: string) {
  const key = `${draftKey}.bom-id.${owner}`
  const existing = localStorage.getItem(key)
  if (existing) return existing
  const designId = crypto.randomUUID()
  localStorage.setItem(key, designId)
  return designId
}

export async function saveFs62Rendering(designId: string, images: Record<'front' | 'left' | 'right', Blob>) {
  const form = new FormData()
  form.set('designId', designId)
  for (const [view, image] of Object.entries(images)) form.set(view, image, `${view}.png`)
  const response = await apiFetch<{ code: 0; data: { images: Record<'front' | 'left' | 'right', string> } }>(
    `${base}/renderings`, { method: 'POST', body: form },
  )
  return response.data
}

export async function getLatestFs62Rendering(designId: string) {
  const response = await apiFetch<{ code: 0; data: { images: Record<'front' | 'left' | 'right', string> } | null }>(
    `${base}/renderings/latest?designId=${encodeURIComponent(designId)}`,
  )
  return response.data
}

export async function downloadFs62Bom(name: string, layout: Fs62BomLayout, saved?: Pick<SavedBom, 'id' | 'revision'>) {
  const response = await apiFetch.raw<Blob, 'blob'>(saved ? `${base}/versions/${encodeURIComponent(saved.id)}/xlsx` : `${base}/xlsx`, {
    ...(saved ? {} : { method: 'POST', body: { name, layout } }), responseType: 'blob', retry: 0, timeout: 120000,
  })
  if (!response._data?.size || !response.headers.get('content-type')?.includes('spreadsheetml')) throw new Error('Invalid FS62 BOM download')
  const url = URL.createObjectURL(response._data)
  const link = document.createElement('a')
  link.href = url
  link.download = `${name.replace(/[<>:"/\\|?*]/g, '_')}${saved ? `_v${saved.revision}` : ''}_方案清单.xlsx`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export interface Fs62FixtureModel {
  id: string
  kind: 'counter' | 'display' | 'meeting' | 'other'
  name: string
  width: number
  depth: number
  height: number
  group?: string
  publisher?: string
  license?: string
  sku?: string
  thumbnail?: string
}

export async function listFs62FixtureModels(): Promise<Fs62FixtureModel[]> {
  try {
    const response = await apiFetch<{ code: 0; data: { models: Fs62FixtureModel[] } }>(
      `${base}/fixture-models`,
    )
    return response.data.models
  } catch {
    return []
  }
}
