import { apiFetch } from '@/lib/api-client'

export interface CanvasTemplate {
  id: string
  key: string
  name: string
  description: string
  paper: string
  ink: string
  accent: string
  marks: string
  sortOrder: number
}

export async function fetchCanvasTemplates(): Promise<CanvasTemplate[]> {
  const res = await apiFetch<{ code: number; data: { items: CanvasTemplate[] } }>(
    '/api/v1/client/design/canvas-templates',
    { retry: 1 },
  )
  return res.data.items
}
