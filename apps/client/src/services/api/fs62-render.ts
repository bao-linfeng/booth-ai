import type { LayoutEntity, LayoutBrief } from '@/features/fs62-layout/types'
import { inwardArchSide, wallFrame } from '@/features/fs62-layout/arch-geometry'
import { apiFetch } from '@/lib/api-client'

const RENDER_VIEWS = ['front', 'left', 'right'] as const

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .filter(([, nested]) => nested !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => `${JSON.stringify(key)}:${stableJson(nested)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export async function fs62SourceHash(source: unknown) {
  const bytes = new TextEncoder().encode(stableJson(source))
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

export type Fs62RenderView = typeof RENDER_VIEWS[number]
export function buildFs62RenderPayload(input: {
  width: number
  depth: number
  height: number
  entities: LayoutEntity[]
  brief: LayoutBrief
  artworkImages?: Record<string, string>
  structureOnly?: boolean
}) {
  const walls: Record<string, unknown>[] = []
  const doors: Record<string, unknown>[] = []
  const columns: Record<string, unknown>[] = []
  const fixtures: Record<string, unknown>[] = []
  const width = Math.round(input.width * 1000)
  const depth = Math.round(input.depth * 1000)

  for (const entity of input.entities) {
    if (entity.kind === 'wall' || entity.kind === 'door') {
      const vertical = Math.abs(entity.angle ?? (entity.width < entity.depth ? 90 : 0)) === 90
      if (entity.kind === 'door') {
        doors.push({ name: entity.name, x: Math.round(entity.x), y: Math.round(input.depth * 1000 - entity.y - entity.depth), angle: entity.angle ?? (vertical ? 90 : 0), height: entity.height ?? 2480 })
        continue
      }
      const { angle, length, thickness } = wallFrame(entity, depth)
      const wall: Record<string, unknown> = {
        id: entity.id,
        name: entity.name,
        x: Math.round(entity.x),
        y: Math.round(input.depth * 1000 - entity.y - entity.depth),
        length,
        thickness,
        angle,
        bare: Boolean(entity.bare),
        ...(input.structureOnly && entity.height !== undefined ? { height: entity.height } : {}),
        arches: (entity.arches ?? []).map(arch => ({ ...arch, side: arch.side ?? inwardArchSide(entity, width, depth) })),
      }
      walls.push(wall)
    } else if (entity.kind === 'column') {
      columns.push({ name: entity.name, x: Math.round(entity.x), y: Math.round(input.depth * 1000 - entity.y - entity.depth), angle: entity.angle ?? 0,
        ...(input.structureOnly && entity.height !== undefined ? { height: entity.height } : {}),
      })
    } else {
      fixtures.push({
        name: entity.name,
        kind: entity.fixtureKind ?? 'other',
        x: Math.round(entity.x),
        y: Math.round(input.depth * 1000 - entity.y - entity.depth),
        width: Math.round(entity.width),
        depth: Math.round(entity.depth),
        angle: entity.angle ?? 0,
        ...(entity.modelId ? { modelId: entity.modelId } : {}),
      })
    }
  }

  const layout = {
    width,
    depth,
    height: input.structureOnly ? Math.round(input.height * 1000) : Math.max(2495, Math.round(input.height * 1000)),
    walls,
    columns,
    doors,
    fixtures,
    brief: input.brief,
  }
  const payload: Record<string, unknown> = { layout }
  if (input.artworkImages && walls.length) {
    const artworkImages = input.artworkImages
    const previewFaces: Record<string, string> = {}
    const artworkFiles: Record<string, string> = {}
    walls.forEach((wall, index) => {
      const key = `w${index + 1}`
      for (const face of ['front', 'back']) {
        const faceKey = `${key}-${face}`
        previewFaces[faceKey] = `wall:${String(wall.name)}:${face}`
        const image = artworkImages[`${String(wall.id)}:${face}`]
        if (image) artworkFiles[faceKey] = image
      }
    })
    payload.preview_faces = previewFaces
    if (Object.keys(artworkFiles).length) payload.artworkFiles = artworkFiles
  }
  return payload
}

export interface Fs62ModelJob {
  id: string
  sourceHash: string
  status: 'pending' | 'queued' | 'running' | 'succeeded' | 'failed'
  errorMessage: string | null
  modelUrl: string | null
  previews: Partial<Record<Fs62RenderView, string>> | null
  structureOnly: boolean
}

const base = '/api/v1/client/booth-designs/bom/model-jobs'

export async function submitFs62ModelJob(
  designId: string,
  payload: ReturnType<typeof buildFs62RenderPayload>,
  sourceHash: string,
  structureOnly = false,
) {
  const artworkFiles = payload.artworkFiles as Record<string, string> | undefined
  const response = await apiFetch<{ code: 0; data: { id: string; status: string } }>(base, {
    method: 'POST', body: {
      designId,
      sourceHash,
      layout: payload.layout,
      structureOnly,
      preview_faces: payload.preview_faces,
      artworkFiles: artworkFiles && Object.fromEntries(Object.entries(artworkFiles).map(([face, image]) => [
        face,
        image.replace(/^data:image\/jpeg;base64,/, ''),
      ])),
    },
  })
  return response.data.id
}

export async function getFs62ModelJob(jobId: string) {
  const response = await apiFetch<{ code: 0; data: Fs62ModelJob }>(`${base}/${encodeURIComponent(jobId)}`, { retry: 0 })
  return response.data
}

export async function downloadFs62Glb(jobId: string) {
  // 长时间编辑后预览地址可能已过期，按原任务重新获取签名。
  const job = await getFs62ModelJob(jobId)
  if (!job.modelUrl) throw new Error('模型尚未就绪')
  const response = await fetch(job.modelUrl, { credentials: 'omit' })
  if (!response.ok) throw new Error('模型下载失败')
  const blob = await response.blob()
  const header = new DataView(await blob.slice(0, 12).arrayBuffer())
  if (header.byteLength < 12 || header.getUint32(0) !== 0x676c5446 || header.getUint32(8, true) !== blob.size) {
    throw new Error('无效的 GLB 文件')
  }
  saveBlob(blob, job.structureOnly ? 'FS62-framework.glb' : 'FS62.glb')
}

export async function downloadFs62Render(jobId: string, view: Fs62RenderView) {
  const job = await getFs62ModelJob(jobId)
  const url = job.previews?.[view]
  if (!url) throw new Error('效果图尚未就绪')
  const response = await fetch(url, { credentials: 'omit' })
  if (!response.ok) throw new Error('效果图下载失败')
  const blob = await response.blob()
  const header = new DataView(await blob.slice(0, 8).arrayBuffer())
  if (header.byteLength < 8 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a) {
    throw new Error('无效的 PNG 文件')
  }
  saveBlob(blob, `FS62-${view}.png`)
}

function saveBlob(blob: Blob, filename: string) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  try {
    link.href = url
    link.download = filename
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

export async function getLatestFs62ModelJob(designId: string, sourceHash: string, structureOnly = false) {
  const query = new URLSearchParams({ designId, sourceHash, structureOnly: String(structureOnly) })
  const response = await apiFetch<{ code: 0; data: Fs62ModelJob | null }>(`${base}/latest?${query}`, { retry: 0 })
  return response.data
}
