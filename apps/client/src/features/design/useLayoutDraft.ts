import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  cancelLayoutJob, createDesignDraft, getCurrentDesignDraft, getDesignDraft, retryLayoutJob,
  type CreateDesignDraft, type ServerDesignDraft,
} from '@/services/api/design/drafts'
import { watchLayoutJob, type LayoutGenerationInput } from '@/services/api/design/layouts'

export function useLayoutDraft(onSuccess?: (designId: string) => void, onInvalid?: () => void) {
  const current = ref<ServerDesignDraft | null>(null)
  const loading = ref(false)
  const loadFailed = ref(false)
  const submitting = ref(false)
  const cancelling = ref(false)
  const running = computed(() => ['pending', 'generating'].includes(current.value?.layoutJob?.status ?? ''))
  let generation = 0
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let stop: (() => void) | undefined
  let attempt: { fingerprint: string; requestId: string } | undefined

  function resetSubscription() {
    generation++
    clearTimeout(reconnect)
    stop?.()
    stop = undefined
    loading.value = false
    return generation
  }

  const authStore = useAuthStore()
  const { t } = useI18n()
  const planJob = computed(() => current.value?.layoutJob)
  const planStage = computed(() => {
    if (submitting.value) return t('designStudio.planSubmitting')
    if (planJob.value?.stage && running.value) return t(`designStudio.planStage.${planJob.value.stage}`)
    if (running.value) return t('designStudio.planPending')
    if (planJob.value?.status === 'succeeded') return t('designStudio.planReady')
    if (planJob.value?.status === 'failed') return boothPlanErrorMessage(planJob.value.reason ?? undefined)
    if (planJob.value?.status === 'cancelled') return t('designStudio.planCancelled')
    return ''
  })
  function boothPlanErrorMessage(reason?: string) {
    const messages: Record<string, string> = {
      BOOTH_PLAN_MODEL_UNAVAILABLE: 'designStudio.planModelUnavailable',
      BOOTH_PLAN_PROVIDER_AUTH_FAILED: 'designStudio.planProviderAuthFailed',
      BOOTH_PLAN_PROVIDER_REQUEST_REJECTED: 'designStudio.planProviderRequestRejected',
      BOOTH_PLAN_PROVIDER_REQUEST_FAILED: 'designStudio.planProviderRequestFailed',
      BOOTH_PLAN_PROVIDER_RATE_LIMITED: 'designStudio.planProviderRateLimited',
      BOOTH_PLAN_PROVIDER_TIMEOUT: 'designStudio.planProviderTimeout',
      BOOTH_PLAN_PROVIDER_UNAVAILABLE: 'designStudio.planProviderUnavailable',
      BOOTH_PLAN_IMAGE_LOADING_FAILED: 'designStudio.planImageUnavailable',
      BOOTH_PLAN_MODEL_PREPARATION_FAILED: 'designStudio.planInferenceError',
      BOOTH_PLAN_VALIDATION_FAILED: 'designStudio.planResponseShapeInvalid',
      BOOTH_PLAN_IMAGE_INVALID: 'designStudio.planImageInvalid',
      BOOTH_PLAN_IMAGE_UNAVAILABLE: 'designStudio.planImageUnavailable',
      BOOTH_PLAN_RESPONSE_NOT_JSON: 'designStudio.planResponseNotJson',
      BOOTH_PLAN_RESPONSE_TOO_LARGE: 'designStudio.planResponseTooLarge',
      BOOTH_PLAN_WALLS_INVALID: 'designStudio.planWallsInvalid',
      BOOTH_PLAN_LAYOUT_INVALID: 'designStudio.planLayoutInvalid',
      BOOTH_PLAN_SUMMARY_INVALID: 'designStudio.planSummaryInvalid',
      BOOTH_PLAN_CHECKS_INVALID: 'designStudio.planChecksInvalid',
      BOOTH_PLAN_ENTRANCE_INVALID: 'designStudio.planEntranceInvalid',
      BOOTH_PLAN_RESPONSE_SHAPE_INVALID: 'designStudio.planResponseShapeInvalid',
      BOOTH_PLAN_FIXTURES_INVALID: 'designStudio.planFixturesInvalid',
      BOOTH_PLAN_STORAGE_ROOMS_INVALID: 'designStudio.planStorageRoomsInvalid',
      BOOTH_PLAN_TOP_STRUCTURES_INVALID: 'designStudio.planTopStructuresInvalid',
      BOOTH_PLAN_TOP_STRUCTURE_INVALID: 'designStudio.planTopStructureInvalid',
    }
    const key = reason ? messages[reason] : undefined
    return key ? t(key) : t('designStudio.planInferenceError')
  }

  // 旧标签页不应在账号切换后展示原草稿，也不能用旧登录态重新激活它。
  function onAccountStorage(event: StorageEvent) {
    if (event.key === 'auth' || event.key === null) invalidate()
  }

  watch(() => authStore.currentUser?.id, () => invalidate())

  window.addEventListener('storage', onAccountStorage)
  onBeforeUnmount(() => {
    window.removeEventListener('storage', onAccountStorage)
    resetSubscription()
  })

  function apply(draft: ServerDesignDraft | null, follow: boolean) {
    const version = resetSubscription()
    current.value = draft
    loadFailed.value = false
    const job = draft?.layoutJob
    if (!draft || !job) return
    if (job.status === 'succeeded' && follow && job.result) onSuccess?.(draft.designId)
    if (!running.value) return

    const refresh = () => {
      if (generation === version) void load(draft.designId, follow)
    }
    stop = watchLayoutJob(draft.designId, job.jobId, update => {
      if (generation !== version || !current.value?.layoutJob) return
      if (!['pending', 'generating'].includes(update.status)) {
        // 终态以持久化的草稿为准，事件不承载平面结果。
        refresh()
        return
      }
      current.value.layoutJob.status = update.status
      current.value.layoutJob.stage = update.stage
    }, () => {
      if (generation === version) reconnect = setTimeout(refresh, 2000)
    })
  }

  function invalidate() {
    resetSubscription()
    current.value = null
    attempt = undefined
    loadFailed.value = true
    onInvalid?.()
  }

  async function load(id?: string, follow = false) {
    const version = resetSubscription()
    loading.value = true
    try {
      const draft = await (id ? getDesignDraft(id) : getCurrentDesignDraft())
      if (generation === version) apply(draft, follow)
    } catch (failure) {
      if (generation !== version) return
      const status = (failure as { statusCode?: number }).statusCode
      if (status && status >= 400 && status < 500 && status !== 429) return invalidate()
      loading.value = false
      loadFailed.value = true
      // 断线后在原任务上恢复。主动查询失败保留重试入口。
      if (id) reconnect = setTimeout(() => void load(id, follow), 5000)
    }
  }

  async function submit(
    referenceAssetIds: string[], generationInput: LayoutGenerationInput, conceptJobId: string | undefined,
    editingDraftId: string,
    replace: (current: ServerDesignDraft, next: CreateDesignDraft) => Promise<ServerDesignDraft | 'continue' | null>,
  ) {
    if (submitting.value || cancelling.value || loadFailed.value || loading.value) return
    const draft = current.value
    if (editingDraftId && draft?.designId !== editingDraftId) {
      throw Object.assign(new Error('Draft changed'), { reason: 'DESIGN_DRAFT_CONFLICT' })
    }
    if (editingDraftId && running.value) return
    const input = { referenceAssetIds: [...referenceAssetIds], generationInput }
    const fingerprint = JSON.stringify([editingDraftId, draft?.designId, draft?.revision, input, conceptJobId])
    if (attempt?.fingerprint !== fingerprint) attempt = { fingerprint, requestId: crypto.randomUUID() }
    const requestId = attempt.requestId
    const version = resetSubscription()
    submitting.value = true
    try {
      const body: CreateDesignDraft = { ...input, sourceType: conceptJobId ? 'concept' : 'reference', conceptJobId, requestId }
      let next: ServerDesignDraft | 'continue' | null
      if (draft && editingDraftId) {
        next = await retryLayoutJob(draft.designId, { ...input, revision: draft.revision, requestId })
      } else if (draft) {
        next = await replace(draft, body)
      } else {
        try {
          next = await createDesignDraft(body)
        } catch (error) {
          const reason = (error as { data?: { error?: { reason?: string } } }).data?.error?.reason
          if (generation !== version || reason !== 'DESIGN_DRAFT_EXISTS') throw error
          // 另一标签页抢先建稿。读取失败时要求重试查询，不能按无草稿继续。
          const existing = await getCurrentDesignDraft().catch(() => {
            if (generation === version) loadFailed.value = true
            return null
          })
          if (!existing || generation !== version) return
          current.value = existing
          next = await replace(existing, body)
        }
      }
      if (generation !== version) return
      // 用户处理冲突时原任务可能已结束，恢复订阅前读取最新状态。
      if (!next || next === 'continue') {
        await load()
        return next
      }
      attempt = undefined
      apply(next, true)
      return next
    } catch (error) {
      if (generation !== version) return
      const reason = (error as { data?: { error?: { reason?: string } } }).data?.error?.reason
      if (reason === 'DESIGN_BROWSER_REQUIRED' || reason === 'DESIGN_DRAFT_NOT_EDITABLE') return invalidate()
      if (reason?.startsWith('DESIGN_DRAFT_')) await load()
      throw error
    } finally {
      submitting.value = false
    }
  }

  async function cancel() {
    const draft = current.value
    if (!draft?.layoutJob || !running.value || cancelling.value) return
    const version = resetSubscription()
    cancelling.value = true
    try {
      const next = await cancelLayoutJob(draft.designId, draft.layoutJob.jobId, draft.revision)
      if (generation === version) apply(next, false)
    } catch (error) {
      if (generation === version) await load(draft.designId)
      throw error
    } finally {
      cancelling.value = false
    }
  }

  return { planStage, boothPlanErrorMessage, current, loading, loadFailed, submitting, cancelling, running, load, submit, cancel, invalidate }
}
