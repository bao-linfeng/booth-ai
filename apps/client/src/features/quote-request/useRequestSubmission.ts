import { ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { randomUuid } from '@/lib/random-uuid'
import type { ProjectReceipt } from '@/services/api/quote-requests'
import type { RequestDraft } from './useRequestDraft'
import { ensureVisitor } from '@/features/customer-service/visitor'

const revisionErrors = new Map([
  ['SCHEME_REVISION_CHANGED', 'quoteRequest.errorDataChanged'],
  ['DRAWING_REVISION_CHANGED', 'quoteRequest.errorDataChanged'],
  ['ARTWORK_REVISION_CHANGED', 'quoteRequest.errorDataChanged'],
  ['BOM_REVISION_CHANGED', 'quoteRequest.errorBomStale'],
  ['THEME_SELECTION_CHANGED', 'quoteRequest.errorThemeChanged'],
  ['DESIGN_QUOTE_CHANGED', 'designQuote.changed'],
  ['DESIGN_RECORD_CONFLICT', 'designQuote.changed'],
])

interface SubmissionOptions<T extends { requestKey: string }> {
  draft: Pick<RequestDraft, 'receipt' | 'owner' | 'persist'> & { pending: Ref<T | null> }
  resumeEditing?: () => Promise<void>
  onRouteUnavailable?: () => void
  error: Ref<string>
  /** 仅资料版本变动时，需刷新上下文后重新确认 */
  conflict?: Ref<boolean>
  /** 各类失败提示的 i18n key */
  messages: { accountChanged: string; rejected: string; network: string }
  reasonMessages?: Record<string, string>
  currentUserId: () => string | null
  /** 没有待确认提交时，是否具备新建提交的前提（如报价上下文已加载） */
  ready: () => boolean
  validate: () => boolean
  build: (requestKey: string) => T
  send: (payload: T) => Promise<ProjectReceipt>
}

/**
 * 申请提交协调：校验通过后生成带幂等键的提交并先写入草稿，再发送。
 * 结果未知时保留原请求。首次提交明确被前置限流时可编辑，重试遇限流仍无法判断首次结果。
 */
export function useRequestSubmission<T extends { requestKey: string }>(options: SubmissionOptions<T>) {
  const { t } = useI18n()
  const { draft, error, conflict, messages } = options
  const { pending } = draft
  const busy = ref(false)

  function rejectionMessage(status: number, reason: string | undefined) {
    if (reason && options.reasonMessages?.[reason]) return t(options.reasonMessages[reason])
    if (status === 429) return t('quoteRequest.errorLimited')
    if (reason === 'IDEMPOTENCY_CONFLICT') return t('quoteRequest.errorIdempotency')
    if (status === 409) return t('quoteRequest.errorConflict')
    if (status === 401) return t('quoteRequest.errorAuthFailed')
    if (reason === 'CLAIM_EMAIL_REQUIRED') return t('quoteRequest.validationEmailRequired')
    return t(messages.rejected)
  }

  async function submit() {
    if (busy.value || (!pending.value && !options.ready())) return
    const userId = options.currentUserId()
    if (draft.owner !== userId) { error.value = t(messages.accountChanged); return }
    const retry = !!pending.value
    error.value = ''
    if (!pending.value) {
      if (!options.validate()) return
      pending.value = options.build(randomUuid())
    }
    // 存储不可用时仍发送：同一页面内重试复用内存中的请求键，只是刷新或离开后无法恢复，需在结果未知时明确告知
    const saved = draft.persist()
    busy.value = true
    // 匿名提交先确保已签发客服访客（令牌在 Cookie 中），服务端据此把项目绑定到本访客，之后可带项目咨询客服；失败不阻塞提交
    if (!userId) await ensureVisitor().catch(() => null)
    try {
      if (options.currentUserId() !== userId) { error.value = t(messages.accountChanged); return }
      draft.receipt.value = await options.send(pending.value)
      pending.value = null
      draft.persist()
    } catch (failure: unknown) {
      const status = (failure as { response?: { status?: number } }).response?.status ?? (failure as { statusCode?: number }).statusCode
      const reason = (failure as { data?: { error?: { reason?: string } } }).data?.error?.reason
      if (reason === 'ROUTE_NOT_FOUND' && options.onRouteUnavailable) {
        // 旧请求的首次受理结果仍未知，恢复服务后须用原幂等键重试。
        if (!retry) {
          pending.value = null
          draft.persist()
        }
        options.onRouteUnavailable()
        return
      }
      const limited = status === 429 && reason === 'RATE_LIMITED'
      const keepRequest = !status || status >= 500 || status === 408 || (status === 429 && (!limited || retry))
        || (status === 409 && reason === 'DESIGN_QUOTE_FILE_FAILED')
      if (keepRequest) {
        const message = limited ? 'quoteRequest.errorLimitedRetry' : reason && options.reasonMessages?.[reason]
        error.value = saved ? t(message || messages.network) : t('quoteRequest.errorNetworkUnsaved')
        return
      }
      pending.value = null
      draft.persist()
      const changed = status === 409 && reason && revisionErrors.get(reason)
      if (conflict) conflict.value = !!changed
      const message = changed ? t(changed) : rejectionMessage(status, reason)
      if (!changed) await options.resumeEditing?.()
      if (!error.value) error.value = message
    } finally { busy.value = false }
  }

  return { busy, submit }
}
