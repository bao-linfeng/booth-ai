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

export function draftEditingError(item: ServerDesignDraft) {
  return item.productSystemCode === 'fs62_fabric' ? '' : '此草稿的产品体系暂不支持编辑和保存。'
}

export interface ServerDesignDraft {
  designId: string
  productSystemId: string
  productSystemLabel: string
  productSystemCode: string | null
  revision: number
  name: string | null
  sourceType: DraftStart['sourceType']
  sourceDesignId: string | null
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

type SchemeStart = { sourceType: 'scheme'; schemeCode: string; requestId: string }
export type DraftStart = CreateDesignDraft | { sourceType: 'history'; sourceDesignId: string; requestId: string } | SchemeStart
export type DraftDecision = { action: 'discard' } | { action: 'save'; name: string; target: 'new' | 'update' }

async function deriveDesign({ schemeCode, requestId }: SchemeStart, previous?: DraftDecision & { designId: string; revision: number }) {
  const url = '/api/v1/client/design/records/from-scheme/' + encodeURIComponent(schemeCode)
  return (await apiFetch<{ data: ServerDesignDraft }>(url, {
    method: 'POST', headers, body: previous ? { requestId, previous } : { requestId },
  })).data
}

export async function startDraft(next: DraftStart) {
  if (next.sourceType === 'scheme') {
    await initializeBrowser(false)
    return deriveDesign(next)
  }
  if (next.sourceType !== 'history') return createDesignDraft(next)
  await initializeBrowser(false)
  const url = '/api/v1/client/design/records/' + encodeURIComponent(next.sourceDesignId) + '/edit'
  return (await apiFetch<{ data: ServerDesignDraft }>(url, {
    method: 'POST', headers, body: { requestId: next.requestId },
  })).data
}

export async function replaceDraft({ designId, revision }: ServerDesignDraft, decision: DraftDecision, next: DraftStart) {
  if (next.sourceType === 'scheme') return deriveDesign(next, { designId, revision, ...decision })
  return (await apiFetch<{ data: ServerDesignDraft }>(base + '/replace', {
    method: 'POST', headers, body: { designId, revision, ...decision, next },
  })).data
}

export async function finishDraft(id: string, revision: number, decision: DraftDecision) {
  const { action, ...fields } = decision
  const url = base + '/' + encodeURIComponent(id) + '/' + action
  return (await apiFetch<{ data: { designId: string; revision: number } }>(url, {
    method: 'POST', headers, body: { revision, ...fields },
  })).data
}
