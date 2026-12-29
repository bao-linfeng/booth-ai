import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCredits } from '@/composables/useCredits'
import { randomUuid } from '@/lib/random-uuid'
import { useAuthStore } from '@/stores/auth'
import { getConceptJob, submitConceptJob, type ConceptInput } from '@/services/api/design/concepts'
import {
  createDesignBackgroundOffer, getDesignBackgroundJob, submitDesignBackgroundJob,
  type DesignBackgroundOffer,
} from '@/services/api/design/backgrounds'

type Pending<T> = { requestKey: string; payload: T; jobId?: string }

function restore<T>(key: string, valid: (payload: T) => boolean): Pending<T> | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (saved?.requestKey && typeof saved.requestKey === 'string' &&
      (saved.jobId === undefined || (typeof saved.jobId === 'string' && saved.jobId)) && valid(saved.payload)) return saved
  } catch { /* 存储不可用或损坏 */ }
  return null
}

// 与换主题相同，在 POST 前保存请求。收到回执立即补记任务 ID，详情读取失败后只能重试 GET。
function useGenerationRequest<T, J extends { jobId: string }>(
  scope: string,
  valid: (payload: T) => boolean,
  submit: (payload: T, requestKey: string) => Promise<{ jobId: string }>,
  read: (id: string) => Promise<J>,
) {
  const auth = useAuthStore()
  const { fetchBalance } = useCredits()
  const { t } = useI18n()
  const key = computed(() => auth.currentUser?.id ? `booth:generation:${auth.currentUser.id}:${scope}` : '')
  const pending = shallowRef<Pending<T> | null>(null)
  const busy = ref(false)
  const error = ref('')
  let version = 0
  watch(key, storageKey => {
    version++
    pending.value = storageKey ? restore(storageKey, valid) : null
    busy.value = false
    error.value = ''
  }, { immediate: true, flush: 'sync' })
  onScopeDispose(() => { version++ })

  function save(request: Pending<T> | null) {
    pending.value = request
    try {
      if (request) sessionStorage.setItem(key.value, JSON.stringify(request))
      else sessionStorage.removeItem(key.value)
    } catch { /* 与换主题一致，存储不可用时仍在本页复用原请求 */ }
  }

  function reset() {
    if (busy.value) return
    save(null)
    error.value = ''
  }

  async function run(payload: T, stale?: () => Promise<void>) {
    if (busy.value || !key.value) return
    const current = version
    busy.value = true
    error.value = ''
    const request = pending.value ?? { payload, requestKey: randomUuid() }
    try {
      if (!request.jobId) {
        save(request)
        const { jobId } = await submit(request.payload, request.requestKey)
        if (current !== version) return
        if (!jobId) throw new Error('Missing job ID')
        save({ ...request, jobId })
        void fetchBalance()
      }
      const jobId = pending.value!.jobId!
      const job = await read(jobId)
      if (current !== version) return
      if (job.jobId !== jobId) throw new Error('Unexpected job ID')
      save(null)
      return job
    } catch (failure) {
      if (current !== version) return
      const e = failure as { data?: { error?: { reason?: string } }; response?: { status?: number }; statusCode?: number }
      const status = e?.response?.status ?? e?.statusCode
      const reason = e?.data?.error?.reason
      if (pending.value?.jobId) {
        error.value = t('designStudio.generationAccepted')
      } else if (status && status >= 400 && status < 500 && ![408, 429].includes(status)) {
        save(null)
        if (status === 402) {
          void fetchBalance()
          error.value = t('schemeTheme.errorInsufficientCredits')
        } else if (reason === 'OFFER_STALE' && stale) {
          await stale()
        } else if (reason && ['OFFER_EXPIRED', 'OFFER_STALE', 'OFFER_MISMATCH'].includes(reason)) {
          error.value = t('schemeTheme.errorExpiredOrChanged')
        } else {
          error.value = t(scope === 'concept' ? 'designStudio.conceptSubmitError' : 'designStudio.canvasSubmitError')
        }
      } else {
        void fetchBalance()
        error.value = t('schemeTheme.errorNetworkConfirm')
      }
    } finally {
      if (current === version) busy.value = false
    }
  }

  const notice = computed(() => error.value || (pending.value && !busy.value
    ? t(pending.value.jobId ? 'designStudio.generationAccepted' : 'schemeTheme.pendingRestored') : ''))
  const retryLabel = computed(() => t(pending.value?.jobId ? 'designStudio.readGeneration' : 'schemeTheme.dialogRetryConfirm'))
  return { pending, busy, error, notice, retryLabel, reset, run }
}

type ConceptRequest = { input: ConceptInput; expectedUnitCredits: number }

export function useConceptGeneration() {
  return useGenerationRequest('concept',
    (p: ConceptRequest) => Number.isInteger(p?.expectedUnitCredits) && Number.isFinite(p.input?.area) &&
      Number.isFinite(p.input.height) && typeof p.input.description === 'string',
    ({ input, expectedUnitCredits }, key) => submitConceptJob(key, input, expectedUnitCredits),
    getConceptJob,
  )
}

type BackgroundRequest = { prompt: string; offer: DesignBackgroundOffer }

export function useBackgroundGeneration(designId?: string) {
  const { t } = useI18n()
  const auth = useAuthStore()
  const request = useGenerationRequest(designId ? `editor:${designId}` : 'background',
    (p: BackgroundRequest) => typeof p?.prompt === 'string' && typeof p.offer?.id === 'string' &&
      Number.isInteger(p.offer.unitCredits) && Number.isInteger(p.offer.maxCredits),
    ({ prompt, offer }, key) => submitDesignBackgroundJob(prompt, key, offer.id),
    getDesignBackgroundJob,
  )
  const quote = shallowRef<BackgroundRequest | null>(null)
  const preparing = ref(false)
  const busy = computed(() => preparing.value || request.busy.value)
  const confirmation = computed(() => request.pending.value?.payload ?? quote.value)
  const label = computed(() => preparing.value ? t('schemeTheme.updatingCost')
    : request.busy.value ? t('designStudio.canvasGenerating')
      : request.pending.value ? request.retryLabel.value
        : quote.value ? t('schemeTheme.submitConfirm') : t('designStudio.checkCost'))
  let version = 0
  function cancel() {
    version++
    preparing.value = false
    quote.value = null
    request.error.value = ''
  }
  watch(() => auth.currentUser?.id, cancel, { flush: 'sync' })
  onScopeDispose(cancel)

  async function generate(value: string) {
    if (busy.value) return
    if (confirmation.value) {
      const payload = confirmation.value
      quote.value = null
      return request.run(payload)
    }
    const prompt = value.trim()
    if (!prompt) return
    const current = ++version
    preparing.value = true
    request.error.value = ''
    try {
      const result = await createDesignBackgroundOffer(prompt)
      if (current !== version) return
      if (result.available && result.offer) quote.value = { prompt, offer: result.offer }
      else request.error.value = t('designStudio.canvasUnavailable')
    } catch {
      if (current === version) request.error.value = t('schemeTheme.errorCostFetch')
    } finally {
      if (current === version) preparing.value = false
    }
  }

  return { busy, confirmation, label, notice: request.notice, pending: request.pending, reset: request.reset, generate, cancel }
}
