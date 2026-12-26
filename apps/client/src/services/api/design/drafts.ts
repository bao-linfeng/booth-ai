import type { BoothPlan, LayoutGenerationInput, LayoutJob } from './layouts'
import { apiFetch } from '@/lib/api-client'
import type { DesignBomLayout } from './bom'
import type { DesignDraft } from './records'

const base = '/api/v1/client/design/drafts'
const headers = { 'X-Design-Browser': '1' }

interface DraftFields {
  name?: string
  draft?: Partial<DesignDraft>
  layout?: DesignBomLayout
}

export interface CreateDesignDraft extends DraftFields {
  /** 同一次操作重试时复用，不能在发送请求时重新生成。 */
  requestId: string
  sourceType: 'blank' | 'reference' | 'concept' | 'template'
  referenceAssetIds?: string[]
  generationInput?: LayoutGenerationInput
  conceptJobId?: string
}

export interface ServerDesignDraft {
  designId: string
  productSystemId: string
  revision: number
  name: string | null
  sourceType: CreateDesignDraft['sourceType']
  draft: (Partial<DesignDraft> & { plan?: BoothPlan }) | null
  layoutJob: LayoutJob | null
  referenceUrls: string[]
  layout: DesignBomLayout | null
  referenceAssetIds: string[]
  generationInput: LayoutGenerationInput | null
  conceptJobId: string | null
  createdAt: string
  updatedAt: string
}

function browserRequired() {
  return Object.assign(new Error('Design browser identity unavailable'), { reason: 'DESIGN_BROWSER_REQUIRED' })
}

// 首次访问必须在同源互斥锁内完成 Cookie 签发和回读，避免两个标签页各拿到一份身份。
// 只有显式登录、退出才能切换占用，旧标签页查询或新建时不能抢回身份。
async function initializeBrowser(activate: boolean) {
  if (!navigator.locks) throw browserRequired()
  await navigator.locks.request('booth-ai:design-browser', async () => {
    for (let i = 0; i < 2; i++) {
      const { data } = await apiFetch<{ data: { ready: boolean } }>(`${base}/browser`, {
        method: 'POST', headers, body: activate ? { activate: true } : {},
      })
      if (data.ready) return
    }
    throw browserRequired()
  })
}

export function activateDesignBrowser() {
  return initializeBrowser(true)
}

export async function createDesignDraft(body: CreateDesignDraft) {
  await initializeBrowser(false)
  return (await apiFetch<{ data: ServerDesignDraft }>(base, { method: 'POST', headers, body })).data
}

export async function getCurrentDesignDraft() {
  return (await apiFetch<{ data: ServerDesignDraft | null }>(`${base}/current`, { headers })).data
}

export async function getDesignDraft(id: string) {
  return (await apiFetch<{ data: ServerDesignDraft }>(`${base}/${encodeURIComponent(id)}`, { headers })).data
}

export async function updateDesignDraft(id: string, body: DraftFields & { revision: number }) {
  return (await apiFetch<{ data: ServerDesignDraft }>(`${base}/${encodeURIComponent(id)}`, {
    method: 'PATCH', headers, body,
  })).data
}

function jobs(id: string) {
  return `${base}/${encodeURIComponent(id)}/layout-jobs`
}

export async function retryLayoutJob(id: string, body: {
  revision: number
  requestId: string
  referenceAssetIds: string[]
  generationInput: LayoutGenerationInput
}) {
  return (await apiFetch<{ data: ServerDesignDraft }>(jobs(id), { method: 'POST', headers, body })).data
}

export async function cancelLayoutJob(id: string, jobId: string, revision: number) {
  return (await apiFetch<{ data: ServerDesignDraft }>(`${jobs(id)}/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST', headers, body: { revision },
  })).data
}
