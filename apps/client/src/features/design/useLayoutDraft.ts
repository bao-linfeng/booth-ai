import { computed, onBeforeUnmount, ref } from 'vue'
import {
  cancelLayoutJob, createDesignDraft, getCurrentDesignDraft, getDesignDraft, retryLayoutJob,
  type ServerDesignDraft,
} from '@/services/api/design/drafts'
import { watchLayoutJob, type LayoutGenerationInput } from '@/services/api/design/layouts'

export function useLayoutDraft(onSuccess: (designId: string) => void, onInvalid: () => void) {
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

  onBeforeUnmount(resetSubscription)

  function apply(draft: ServerDesignDraft | null, follow: boolean) {
    const version = resetSubscription()
    current.value = draft
    loadFailed.value = false
    const job = draft?.layoutJob
    if (!draft || !job) return
    if (job.status === 'succeeded' && follow && job.result) onSuccess(draft.designId)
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
    onInvalid()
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

  async function submit(referenceAssetIds: string[], generationInput: LayoutGenerationInput, conceptJobId?: string) {
    if (submitting.value || running.value || loadFailed.value || loading.value) return
    const draft = current.value
    const input = { referenceAssetIds: [...referenceAssetIds], generationInput }
    const fingerprint = JSON.stringify([draft?.designId, draft?.revision, input, conceptJobId])
    if (attempt?.fingerprint !== fingerprint) attempt = { fingerprint, requestId: crypto.randomUUID() }
    const requestId = attempt.requestId
    const version = resetSubscription()
    submitting.value = true
    try {
      const next = draft
        ? await retryLayoutJob(draft.designId, { ...input, revision: draft.revision, requestId })
        : await createDesignDraft({ ...input, sourceType: conceptJobId ? 'concept' : 'reference', conceptJobId, requestId })
      if (generation !== version) return
      attempt = undefined
      apply(next, true)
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

  return { current, loading, loadFailed, submitting, cancelling, running, load, submit, cancel, invalidate }
}
