import { reactive, ref, shallowRef, watch } from 'vue'
import type { ProjectReceipt, QuoteRequest } from '@/services/api/quote-requests'
import type { DesignQuoteRequest } from '@/services/api/design-quote-requests'
import type { CustomRequest } from '@/services/api/custom-requests'
import type { CurrentUser } from '@/services/types/user.type'
import { readManualHandoff, requestDraftKey, type ManualHandoff } from '@/features/selection/handoff'
import { isRecord, isRequirement, isStringArray } from '@/features/selection/session'
import { emptyRequirement } from '@/features/selection/types'
import { createRequestForm, type RequestForm } from './form'

type Requests = { scheme: QuoteRequest; manual: CustomRequest; design: DesignQuoteRequest }
type Source = keyof Requests
interface StoredDraft<S extends Source> extends Partial<ManualHandoff> {
  form: Record<string, unknown>
  pending: Requests[S] | null
  receipt?: ProjectReceipt | null
  owner: string | null
}

/** 报价草稿按方案与主题/素材任务区分，同一方案不同主题的填写互不覆盖 */
export function quoteDraftKey(code: string, themeJobId: unknown, artworkJobId: unknown) {
  return `booth:quote-draft:${code}:${String(themeJobId ?? 'standard')}:${String(artworkJobId ?? 'pending')}`
}

function isPending(source: Source, value: unknown) {
  if (!isRecord(value) || typeof value.requestKey !== 'string' || !value.requestKey.trim()) return false
  if (source === 'design') return typeof value.designId === 'string' && Number.isInteger(value.expectedRevision) && typeof value.confirmationToken === 'string' && value.confirmed === true
  if (source === 'manual') return value.entryPoint === 'matching_results' && typeof value.originalDescription === 'string' && isRequirement(value.confirmedRequirements)
  return typeof value.schemeCode === 'string' && Number.isInteger(value.schemeRevision)
}

function isStoredDraft<S extends Source>(source: S, value: unknown): value is StoredDraft<S> {
  if (!isRecord(value) || !(value.owner === null || typeof value.owner === 'string') || !isRecord(value.form)) return false
  // 旧草稿的待确认请求只能按原来源恢复，不能据表单重新生成幂等键。
  const requests = [value.pending, value.pendingManual, value.pendingDesign].filter(item => item != null)
  if (requests.length > 1 || (requests.length && (!isPending(source, requests[0]) || value.receipt))) return false
  value.pending = requests[0] ?? null
  return (value.receipt == null || (isRecord(value.receipt) && typeof value.receipt.projectId === 'string' && typeof value.receipt.projectNo === 'string'))
    && (source !== 'manual' || (
      (value.originalDescription === undefined || typeof value.originalDescription === 'string')
      && (value.confirmedRequirements === undefined || isRequirement(value.confirmedRequirements))
      && (value.unresolvedQuestions === undefined || isStringArray(value.unresolvedQuestions))))
}

function removeStoredDraft(key: string) {
  try { sessionStorage.removeItem(key) } catch { return }
}

/** 存储不可用、内容损坏或结构不符时按无草稿处理，并尽量清除坏数据 */
function readStoredDraft<S extends Source>(key: string, source: S): StoredDraft<S> | null {
  let raw: string | null
  try { raw = sessionStorage.getItem(key) } catch { return null }
  if (!raw) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (isStoredDraft(source, value)) return value
  } catch { /* 内容损坏 */ }
  removeStoredDraft(key)
  return null
}

/** 只采纳已知字段且类型正确的值 */
function restoreForm(form: RequestForm, saved: Record<string, unknown>) {
  for (const key of Object.keys(form) as (keyof RequestForm)[]) {
    const value = saved[key]
    if (key === 'scopeCodes') { if (isStringArray(value)) form.scopeCodes = [...value] }
    else if (key === 'customerType') { if (value === 'company' || value === 'individual') form.customerType = value }
    else if (typeof value === 'string') (form as unknown as Record<string, string>)[key] = value
  }
}

/**
 * 申请页草稿：表单、待确认提交（含幂等键）与回执写入 sessionStorage，登录跳转或刷新后恢复。
 * 草稿记录归属账号，只恢复同一账号的草稿；匿名草稿在没有进行中提交或回执时可被任何账号接手。
 * 匿名提交结果未确认时登录，服务端按不同身份去重，不能以登录身份重发：不恢复其内容（邮箱可能不属于当前账号），
 * 只通过 unconfirmedGuestSubmission 提示用户先到“我的项目”查看是否已受理，避免重复申请。
 * 存储不可用时草稿只保存在内存中，persist 返回 false。
 */
export function useRequestDraft<S extends Source>(source: S, key: string, user: CurrentUser | null) {
  const form = reactive(createRequestForm(user))
  const pending = shallowRef<Requests[S] | null>(null)
  const receipt = ref<(ProjectReceipt & { artworkFixed?: boolean }) | null>(null)
  const owner = user?.id ?? null
  const storageKey = source === 'design' ? key : requestDraftKey(key, owner)
  const saved = readStoredDraft(storageKey, source)
  const draft = saved && (saved.owner === owner || (saved.owner === null && !saved.pending && !saved.receipt)) ? saved : null
  const guest = owner && storageKey !== key ? readStoredDraft(key, source) : null
  const unconfirmedGuestSubmission = guest?.owner === null && !!guest.pending
  if (draft) {
    restoreForm(form, draft.form)
    pending.value = draft.pending
    receipt.value = draft.receipt ?? null
  }
  const manual = source === 'manual' ? createManualFields(draft, owner, unconfirmedGuestSubmission) : null
  function persist(): boolean {
    const data: StoredDraft<S> = { owner, form, pending: pending.value, receipt: receipt.value, ...manual }
    try { sessionStorage.setItem(storageKey, JSON.stringify(data)); return true } catch { return false }
  }
  watch(form, persist)
  if (manual) watch(manual, persist)
  return { source, form, pending, receipt, owner, manual, unconfirmedGuestSubmission, persist }
}

function createManualFields(draft: Partial<ManualHandoff> | null, owner: string | null, guestPending: boolean) {
  const handoff = guestPending ? null : readManualHandoff(owner)
  return reactive({
    originalDescription: draft?.originalDescription ?? handoff?.originalDescription ?? '',
    confirmedRequirements: draft?.confirmedRequirements ?? handoff?.confirmedRequirements ?? emptyRequirement(),
    unresolvedQuestions: draft?.unresolvedQuestions ?? handoff?.unresolvedQuestions ?? [],
  })
}

export type RequestDraft = ReturnType<typeof useRequestDraft>
