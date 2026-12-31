import { footprint } from '@/features/design/placement-geometry'
import type { LayoutEntity, LayoutBrief } from '@/features/design/types'
import { PRODUCT_NAME, FRAME_HEIGHT_MM, TOTAL_HEIGHT_MM, inwardArchSide, wallFrame } from '@/features/design/product-system'
import { saveBlob } from '@/lib/save-blob'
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

export async function designSourceHash(source: unknown) {
  const bytes = new TextEncoder().encode(stableJson(source))
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

export type DesignModelType = 'structure' | 'full'
export type DesignRenderView = typeof RENDER_VIEWS[number]
export function buildDesignRenderPayload(input: {
  width: number
  depth: number
  height: number
  entities: LayoutEntity[]
  brief: LayoutBrief
  artworkImages?: Record<string, string>
  modelType?: DesignModelType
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
        doors.push({ name: entity.name, x: Math.round(entity.x), y: Math.floor(depth - entity.y - footprint(entity).depth + 1e-7), angle: entity.angle ?? (vertical ? 90 : 0), height: entity.height ?? FRAME_HEIGHT_MM })
        continue
      }
      const { angle, length, thickness } = wallFrame(entity, depth)
      const wall: Record<string, unknown> = {
        id: entity.id,
        name: entity.name,
        x: Math.round(entity.x),
        y: Math.floor(depth - entity.y - footprint(entity).depth + 1e-7),
        length,
        thickness,
        angle,
        bare: Boolean(entity.bare),
        ...(input.modelType === 'structure' && entity.height !== undefined ? { height: entity.height } : {}),
        arches: (entity.arches ?? []).map(arch => ({ ...arch, side: arch.side ?? inwardArchSide(entity, width, depth) })),
      }
      walls.push(wall)
    } else if (entity.kind === 'column') {
      columns.push({ name: entity.name, x: Math.round(entity.x), y: Math.floor(depth - entity.y - footprint(entity).depth + 1e-7), angle: entity.angle ?? 0,
        ...(input.modelType === 'structure' && entity.height !== undefined ? { height: entity.height } : {}),
      })
    } else {
      fixtures.push({
        name: entity.name,
        kind: entity.fixtureKind ?? 'other',
        x: Math.round(entity.x),
        y: Math.floor(depth - entity.y - footprint(entity).depth + 1e-7),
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
    height: input.modelType === 'structure' ? Math.round(input.height * 1000) : Math.max(TOTAL_HEIGHT_MM, Math.round(input.height * 1000)),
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

export interface DesignModelJob {
  id: string
  sourceHash: string
  resourceVersion: string | null
  resourcesChanged: boolean | null
  status: 'pending' | 'queued' | 'running' | 'succeeded' | 'failed'
  errorMessage: string | null
  modelUrl: string | null
  previews: Partial<Record<DesignRenderView, string>> | null
  modelType: DesignModelType
}

const base = '/api/v1/client/design/model-jobs'

export async function submitDesignModelJob(
  designId: string,
  payload: ReturnType<typeof buildDesignRenderPayload>,
  sourceHash: string,
  modelType: DesignModelType,
  draftRevision: number,
) {
  const artworkFiles = payload.artworkFiles as Record<string, string> | undefined
  const response = await apiFetch<{ code: 0; data: { id: string; status: string } }>(base, {
    method: 'POST', headers: { 'X-Design-Browser': '1' }, body: {
      designId, draftRevision,
      sourceHash,
      layout: payload.layout,
      modelType,
      preview_faces: payload.preview_faces,
      artworkFiles: artworkFiles && Object.fromEntries(Object.entries(artworkFiles).map(([face, image]) => [
        face,
        image.replace(/^data:image\/jpeg;base64,/, ''),
      ])),
    },
  })
  return response.data.id
}

export async function getDesignModelJob(jobId: string) {
  const response = await apiFetch<{ code: 0; data: DesignModelJob }>(`${base}/${encodeURIComponent(jobId)}`, { headers: { 'X-Design-Browser': '1' }, retry: 0 })
  return response.data
}

export async function downloadDesignGlb(jobId: string) {
  // 长时间编辑后预览地址可能已过期，按原任务重新获取签名。
  const job = await getDesignModelJob(jobId)
  if (!job.modelUrl) throw new Error('模型尚未就绪')
  const response = await fetch(job.modelUrl, { credentials: 'omit' })
  if (!response.ok) throw new Error('模型下载失败')
  const blob = await response.blob()
  const header = new DataView(await blob.slice(0, 12).arrayBuffer())
  if (header.byteLength < 12 || header.getUint32(0) !== 0x676c5446 || header.getUint32(8, true) !== blob.size) {
    throw new Error('无效的 GLB 文件')
  }
  saveBlob(blob, job.modelType === 'structure' ? `${PRODUCT_NAME}-framework.glb` : `${PRODUCT_NAME}.glb`)
}

export async function downloadDesignRender(jobId: string, view: DesignRenderView) {
  const job = await getDesignModelJob(jobId)
  const url = job.previews?.[view]
  if (!url) throw new Error('效果图尚未就绪')
  const response = await fetch(url, { credentials: 'omit' })
  if (!response.ok) throw new Error('效果图下载失败')
  const blob = await response.blob()
  const header = new DataView(await blob.slice(0, 8).arrayBuffer())
  // 部分浏览器仍能解码缺少 IEND 的截断图片，保存前同时检查文件边界与实际解码。
  const end = new DataView(await blob.slice(-12).arrayBuffer())
  if (header.byteLength < 8 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      end.byteLength < 12 || end.getUint32(0) !== 0 || end.getUint32(4) !== 0x49454e44 || end.getUint32(8) !== 0xae426082) {
    throw new Error('无效的 PNG 文件')
  }
  const bitmap = await createImageBitmap(blob)
  bitmap.close()
  saveBlob(blob, `${PRODUCT_NAME}-${view}.png`)
}

export async function getLatestDesignModelJob(designId: string, sourceHash: string, modelType: DesignModelType = 'full') {
  const query = new URLSearchParams({ designId, sourceHash, modelType })
  const response = await apiFetch<{ code: 0; data: DesignModelJob | null }>(`${base}/latest?${query}`, { headers: { 'X-Design-Browser': '1' }, retry: 0 })
  return response.data
}
