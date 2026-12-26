import { apiFetch } from '@/lib/api-client'

const base = '/api/v1/client/design/renderings'

export async function saveDesignRendering(designId: string, draftRevision: number, images: Record<'front' | 'left' | 'right', Blob>) {
  const form = new FormData()
  form.set('designId', designId)
  form.set('draftRevision', String(draftRevision))
  for (const [view, image] of Object.entries(images)) form.set(view, image, `${view}.png`)
  const response = await apiFetch<{ code: 0; data: { images: Record<'front' | 'left' | 'right', string> } }>(
    `${base}`, { method: 'POST', headers: { 'X-Design-Browser': '1' }, body: form },
  )
  return response.data
}

export async function getLatestDesignRendering(designId: string) {
  const response = await apiFetch<{ code: 0; data: { images: Record<'front' | 'left' | 'right', string> } | null }>(
    `${base}/latest?designId=${encodeURIComponent(designId)}`, { headers: { 'X-Design-Browser': '1' } },
  )
  return response.data
}
