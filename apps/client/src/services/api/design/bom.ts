import { apiFetch } from '@/lib/api-client'

interface Located { angle?: number; name: string; x: number; y: number }

export interface DesignBomLayout {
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

export interface DesignBomRow {
  group: string
  name: string
  sku: string
  spec: string
  qty: number
  unit: string
  location: string
}

export interface DesignBomIssue {
  code: string
  severity: 'error' | 'warning'
  message: string
  path?: string
}

export interface DesignBom {
  metrics?: { deckMm?: number; heightMm?: number }
  ruleVersion: number
  rows: DesignBomRow[]
  notes: string[]
  issues?: DesignBomIssue[]
  frames: number
  columns: number
  fixtures: number
  doors: number
  walls: number
  arches: number
  area: number
  heightMm: number
}

export interface DesignBomPreview extends DesignBom {
  productSystemId: string
  productSystemCode: string
  engineVersion: string
}

interface SavedBom { id: string; designId: string; revision: number; bom: DesignBom }

const base = '/api/v1/client/design/bom'

const headers = { 'X-Design-Browser': '1' }

export async function previewDesignBom(layout: DesignBomLayout, signal: AbortSignal, source?: string | { draftId: string }) {
  const scope = typeof source === 'string' ? { designId: source } : source
  const response = await apiFetch<{ code: 0; data: DesignBomPreview }>(`${base}/preview`, { method: 'POST', headers, body: { layout, ...scope }, signal })
  return response.data
}

export async function saveDesignBomVersion(designId: string, designRevision: number, name: string, layout: DesignBomLayout) {
  const response = await apiFetch<{ code: 0; data: SavedBom }>(`${base}/versions`, { method: 'POST', body: { designId, designRevision, name, layout } })
  return response.data
}

type ExportSource = Pick<SavedBom, 'id' | 'revision'> | { draftId: string; preview: DesignBomPreview }

export async function downloadDesignBom(name: string, layout: DesignBomLayout, source: ExportSource) {
  const saved = 'id' in source ? source : undefined
  const body = 'preview' in source ? {
    name, layout, draftId: source.draftId,
    expectedProductSystemId: source.preview.productSystemId,
    expectedRuleVersion: source.preview.ruleVersion,
    expectedEngineVersion: source.preview.engineVersion,
  } : undefined
  const response = await apiFetch.raw<Blob, 'blob'>(saved ? `${base}/versions/${encodeURIComponent(saved.id)}/export` : `${base}/export`, {
    ...(saved ? {} : { method: 'POST', headers, body }), responseType: 'blob', retry: 0, timeout: 120000,
  }).catch(async (error: unknown) => {
    // ofetch also reads JSON error responses as blobs for file requests.
    const data = (error as { data?: unknown }).data
    if (data instanceof Blob && data.type.includes('json')) {
      throw Object.assign(new Error('BOM export failed'), { data: JSON.parse(await data.text()) })
    }
    throw error
  })
  if (!response._data?.size || !response.headers.get('content-type')?.includes('spreadsheetml')) throw new Error('Invalid design BOM download')
  const url = URL.createObjectURL(response._data)
  const link = document.createElement('a')
  link.href = url
  link.download = `${name.replace(/[<>:"/\\|?*]/g, '_')}${saved ? `_v${saved.revision}` : ''}_方案清单.xlsx`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}
