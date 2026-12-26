<script setup lang="ts">
import { FRAME_WIDTH_MM } from '@/features/design/product-system'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, ImageOff, ImagePlus, Loader2, PencilRuler, Ruler, Sparkles, Wand2, X, ZoomIn } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import MainLayout from '@/layouts/MainLayout.vue'
import ExpandableTaskItem from '@/components/ExpandableTaskItem.vue'
import HistoryPreviews from '@/features/design/HistoryPreviews.vue'
import { Button } from '@/components/ui/button'
import { FileUpload } from '@/components/ui/file-upload'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import ImageLightbox from '@/components/ImageLightbox.vue'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useAuthStore } from '@/stores/auth'
import { editorPath } from '@/router/editor'
import ArtworkTargetDialog from '@/features/design/ArtworkTargetDialog.vue'
import { useLayoutDraft } from '@/features/design/useLayoutDraft'
import {
  getBoothDesignCapabilities,
  getConceptJob,
  listConceptJobs,
  selectConceptResult,
  submitConceptJob,
  uploadConceptReference,
  watchConceptJob,
  type ConceptJob,
  type ConceptJobSSEEvent,
} from '@/services/api/design/concepts'
import { shouldRefreshGeneration, useAsyncJob } from '@/composables/useAsyncJob'
import { backgroundJobEvents } from '@/services/api/design/job-events'
import {
  createDesignBackgroundOffer,
  submitDesignBackgroundJob,
  getDesignBackgroundJob,
  listDesignBackgroundJobs,
  type DesignBackgroundJob,
} from '@/services/api/design/backgrounds'

const minSize = FRAME_WIDTH_MM / 1000
const props = defineProps<{ historyTab?: 'concept' | 'art' }>()
const { t } = useI18n()
const router = useRouter()
const authStore = useAuthStore()
const conceptOpen = ref(false)
const referenceOpen = ref(false)
const existingPlanOpen = ref(false)
const area = ref('18')
const height = ref('2.5')
const description = ref('')
const width = ref('')
const depth = ref('')
const reference = ref<File | null>(null)
const referenceAssetId = ref<string>()
const referenceUrl = ref('')
const uploadBusy = ref(false)
const error = ref('')
const capabilitiesLoaded = ref(false)
const liveGenerationAvailable = ref(false)
const planGenerationAvailable = ref(false)
const unitCredits = ref<number | null>(null)
const conceptIndexes = [0, 1, 2]
const activeJob = ref<ConceptJob | null>(null)
const recentJobs = ref<ConceptJob[]>([])
const expandedConceptJobId = ref<string | null>(null)
const conceptJobError = ref('')
const loadedConceptImages = ref<Partial<Record<number, string>>>({})
const conceptInProgress = computed(() => activeJob.value !== null && isConceptInProgress(activeJob.value))
const conceptSlots = computed(() => conceptIndexes.map(index => ({
  index,
  result: activeJob.value?.results.find(result => result.index === index),
  direction: activeJob.value?.directions.find(direction => direction.index === index),
})))
const submitting = ref(false)
const selectedImage = ref<string | null>(null)
const handingOffIndex = ref<number | null>(null)
const refFiles = ref<(File | null)[]>([])
const refAssetIds = ref<string[]>([])
const refPreviews = ref<string[]>([])
const referenceWidth = ref('6')
const referenceDepth = ref('3')
const referenceHeight = ref('2.5')
const storageCorner = ref('auto')
const referenceUploadBusy = ref(false)
const planError = ref('')
const editingDraftId = ref('')
const layoutDraft = useLayoutDraft(id => {
  if (referenceOpen.value) openPlan(id)
}, () => {
  existingPlanOpen.value = false
  referenceOpen.value = false
  resetReferenceDialog()
})
const { current: currentDraft, loading: draftLoading, loadFailed: draftLoadFailed, submitting: planSubmitting, cancelling, running } = layoutDraft
const planBusy = computed(() => planSubmitting.value || running.value || cancelling.value)
const planJob = computed(() => currentDraft.value?.layoutJob)
const planStage = computed(() => {
  if (planSubmitting.value) return t('designStudio.planSubmitting')
  if (planJob.value?.stage && running.value) return t(`designStudio.planStage.${planJob.value.stage}`)
  if (running.value) return t('designStudio.planPending')
  if (planJob.value?.status === 'succeeded') return t('designStudio.planReady')
  if (planJob.value?.status === 'failed') return boothPlanErrorMessage(planJob.value.reason ?? undefined)
  if (planJob.value?.status === 'cancelled') return t('designStudio.planCancelled')
  return t('designStudio.planExists')
})
let uploadVersion = 0
let pollTimer: ReturnType<typeof setInterval> | undefined  // SSE 不可用时的兜底轮询
let pollingJob: ConceptJob | null = null
let conceptStopWatcher: (() => void) | undefined
let conceptRefreshVersion = 0
let conceptResultTimer: ReturnType<typeof setTimeout> | undefined
let focusResultsOnClose = false
let disposed = false

// --- Canvas Artwork State ---
const canvasOpen = ref(false)
const canvasPhase = ref<'form' | 'generating' | 'results'>('form')
const canvasPrompt = ref('')
const canvasSubmitting = ref(false)
const canvasError = ref('')
const canvasUnitCredits = ref<null | number>(null)
const artMode = computed(() => props.historyTab === 'art' || (!props.historyTab && router.currentRoute.value.name === 'Background'))
const targetJob = ref('')
const historyError = ref('')
const estimatedSize = ref(false)
const canvasActiveJob = ref<DesignBackgroundJob | null>(null)
const canvasJobHistory = ref<{ jobId: string; status: string; deliveryStatus: string; createdAt: string; prompt?: string }[]>([])
const canvasJobDetails = ref<Record<string, DesignBackgroundJob>>({})
const expandedCanvasJobId = ref<string | null>(null)

// 旧标签页不应在账号切换后展示原草稿，也不能用旧登录态重新激活它。
function onAccountStorage(event: StorageEvent) {
  if (event.key === 'auth' || event.key === null) layoutDraft.invalidate()
}

watch(() => authStore.currentUser?.id, () => layoutDraft.invalidate())

onMounted(() => {
  window.addEventListener('storage', onAccountStorage)
  if (!props.historyTab && artMode.value) openCanvasDialog()
  if (!artMode.value && authStore.isLoggedIn) void layoutDraft.load()
  void loadHistory()
})

async function loadHistory() {
  historyError.value = ''
  capabilitiesLoaded.value = false
  try {
    if (!artMode.value) {
      const capabilities = await getBoothDesignCapabilities()
      liveGenerationAvailable.value = capabilities.liveGenerationAvailable
      planGenerationAvailable.value = capabilities.planGenerationAvailable
      unitCredits.value = capabilities.unitCredits
      if (!authStore.isLoggedIn) return
      recentJobs.value = await listConceptJobs()
      const runningConcept = recentJobs.value.find(isConceptInProgress)
      if (runningConcept && !disposed) {
        expandedConceptJobId.value = runningConcept.jobId
        showConceptJob(runningConcept)
      }
      return
    }
    if (!authStore.isLoggedIn) return
    const { items } = await listDesignBackgroundJobs()
    if (disposed) return
    canvasJobHistory.value = items
    const running = items.find(j => ['pending', 'queued', 'running', 'settling'].includes(j.status))
    if (running) {
      const job = await getDesignBackgroundJob(running.jobId)
      if (disposed) return
      canvasActiveJob.value = job
      canvasJobDetails.value[job.jobId] = job
      rememberCanvasJob(job, running.createdAt)
      expandedCanvasJobId.value = job.jobId
      canvasWatcher.startWithData(job.jobId, job)
    }
  } catch {
    historyError.value = t(artMode.value ? 'designStudio.canvasLoadError' : 'designStudio.conceptLoadError')
  } finally {
    capabilitiesLoaded.value = true
  }
}

onBeforeUnmount(() => {
  disposed = true
  window.removeEventListener('storage', onAccountStorage)
  stopConceptWatcher()
  if (referenceUrl.value.startsWith('blob:')) URL.revokeObjectURL(referenceUrl.value)
  for (const p of refPreviews.value) if (p.startsWith('blob:')) URL.revokeObjectURL(p)
})

function chooseFile(file: File) {
  const allowed = ['image/jpeg', 'image/png', 'image/webp']
  if (!allowed.includes(file.type) || file.size > 30 * 1024 * 1024) {
    error.value = t('designStudio.conceptInvalidImage')
    return
  }
  reference.value = file
  referenceAssetId.value = undefined
  if (referenceUrl.value.startsWith('blob:')) URL.revokeObjectURL(referenceUrl.value)
  referenceUrl.value = URL.createObjectURL(file)
  error.value = ''
  void uploadReference(file)
}

function referenceUploadError(failure: unknown) {
  const response = failure as { statusCode?: number; data?: { error?: { reason?: string } } } | null
  if (response?.statusCode === 413) return t('designStudio.conceptInvalidImage')
  if (response?.statusCode === 429) return t('designStudio.referenceRateLimited')
  if (response?.data?.error?.reason === 'IMAGE_INVALID') return t('designStudio.referenceImageUnreadable')
  return t('designStudio.conceptUploadError')
}

async function uploadReference(file: File) {
  uploadBusy.value = true
  try {
    const uploaded = await uploadConceptReference(file)
    if (reference.value === file) {
      referenceAssetId.value = uploaded.assetId
      URL.revokeObjectURL(referenceUrl.value)
      referenceUrl.value = uploaded.previewUrl
    }
  } catch (failure) {
    clearReference()
    error.value = referenceUploadError(failure)
  } finally {
    uploadBusy.value = false
  }
}

function clearReference() {
  if (referenceUrl.value.startsWith('blob:')) URL.revokeObjectURL(referenceUrl.value)
  reference.value = null
  referenceAssetId.value = undefined
  referenceUrl.value = ''
  error.value = ''
}

async function generateConcepts() {
  if (submitting.value || uploadBusy.value) return
  error.value = ''
  submitting.value = true
  try {
    const input = {
      area: Number(area.value),
      height: height.value ? Number(height.value) : 2.5,
      description: description.value.trim(),
      ...(width.value ? { width: Number(width.value) } : {}),
      ...(depth.value ? { depth: Number(depth.value) } : {}),
      ...(referenceAssetId.value ? { referenceAssetId: referenceAssetId.value } : {}),
    }
    const { jobId } = await submitConceptJob(crypto.randomUUID(), input)
    if (disposed) return
    showConceptJob({
      jobId, input, status: 'pending', mode: 'generated', directions: conceptIndexes.map(index => ({
        index, status: 'pending', reason: null, imageUrl: null, theme: null,
      })), results: [],
      selected: null, selectedAssetId: null, createdAt: new Date().toISOString(), completedAt: null,
    })
    expandedConceptJobId.value = jobId
    focusResultsOnClose = conceptOpen.value
    conceptOpen.value = false
  } catch {
    error.value = t('designStudio.conceptSubmitError')
  } finally {
    submitting.value = false
  }
}

function isConceptInProgress(job: ConceptJob) {
  return job.status === 'pending' || job.status === 'queued' || job.status === 'running' || job.status === 'settling'
}

function rememberConceptJob(job: ConceptJob) {
  const index = recentJobs.value.findIndex(item => item.jobId === job.jobId)
  if (index === -1) recentJobs.value = [job, ...recentJobs.value].slice(0, 30)
  else recentJobs.value[index] = job
}

function showConceptJob(job: ConceptJob) {
  conceptRefreshVersion++
  stopConceptWatcher()
  activeJob.value = { ...job }
  conceptJobError.value = ''
  loadedConceptImages.value = {}
  rememberConceptJob(job)
  if (isConceptInProgress(job)) {
    startConceptWatcher(job.jobId)
  } else {
    void refreshActiveJob()
  }
}

function isConceptDirectionLoading(direction: ConceptJob['directions'][number] | undefined) {
  if (!direction) return conceptInProgress.value
  if (direction.status === 'failed') return false
  if (direction.status === 'submitting' || direction.status === 'generated') return true
  return (direction.status === 'pending' || direction.status === 'succeeded') && conceptInProgress.value
}

async function syncConceptJobResults(watchedJobId: string) {
  const version = ++conceptRefreshVersion
  try {
    const refreshed = await getConceptJob(watchedJobId)
    if (disposed || version !== conceptRefreshVersion || activeJob.value?.jobId !== watchedJobId) return
    const current = activeJob.value
    if (!isConceptInProgress(refreshed)) {
      activeJob.value = refreshed
      rememberConceptJob(refreshed)
      return
    }
    const resultByIndex = new Map(refreshed.results.map(item => [item.index, item]))
    activeJob.value = {
      ...current,
      results: refreshed.results.length >= current.results.length ? refreshed.results : current.results,
      directions: current.directions.map(direction => {
        const result = resultByIndex.get(direction.index)
        return result
          ? { ...direction, imageUrl: result.imageUrl, theme: result.theme }
          : direction
      }),
    }
    rememberConceptJob(activeJob.value)
  } catch { /* 保留 SSE 事件已更新的本地状态 */ }
}

function stopConceptWatcher() {
  clearTimeout(conceptResultTimer)
  conceptResultTimer = undefined
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = undefined
  conceptStopWatcher?.()
  conceptStopWatcher = undefined
}

function startConceptWatcher(jobId: string) {
  conceptStopWatcher = watchConceptJob(jobId, {
    onUpdate: event => void handleConceptEvent(event, jobId),
    onError: () => {
      if (pollTimer || disposed || activeJob.value?.jobId !== jobId || !isConceptInProgress(activeJob.value)) return
      void refreshActiveJob()
      let attempts = 0
      pollTimer = setInterval(() => {
        if (++attempts < 5) void refreshActiveJob()
        else {
          stopConceptWatcher()
          startConceptWatcher(jobId)
        }
      }, 2000)
    },
  })
}

async function handleConceptEvent(event: ConceptJobSSEEvent, watchedJobId: string) {
  if (disposed || activeJob.value?.jobId !== watchedJobId) return
  if (!event || typeof event !== 'object' || !('type' in event) || !event.type) return

  if (event.type === 'snapshot') {
    clearTimeout(conceptResultTimer)
    conceptResultTimer = undefined
    conceptRefreshVersion++
    const { type: _t, ...job } = event as { type: 'snapshot' } & ConceptJob
    activeJob.value = job
    conceptJobError.value = ''
    if (!isConceptInProgress(job)) stopConceptWatcher()
    rememberConceptJob(activeJob.value)
    return
  }

  const job = activeJob.value
  if (!job) return

  if (event.type === 'status_changed') {
    activeJob.value = { ...job, status: event.status as ConceptJob['status'] }
    rememberConceptJob(activeJob.value)
  } else if (event.type === 'direction_updated') {
    const { index, status, reason } = event.direction
    activeJob.value = {
      ...job,
      directions: job.directions.map(d =>
        d.index === index ? { ...d, status: status as ConceptJob['directions'][0]['status'], reason } : d,
      ),
    }
    rememberConceptJob(activeJob.value)
    if (status === 'succeeded' && conceptResultTimer === undefined) {
      // 合并连续出图通知，若紧接着收到终态则只读取最终结果。
      conceptResultTimer = setTimeout(() => {
        conceptResultTimer = undefined
        void syncConceptJobResults(watchedJobId)
      }, 80)
    }
  } else if (event.type === 'settled') {
    // 任务终态：停止 SSE，补取一次完整视图（含签名 URL）
    const version = ++conceptRefreshVersion
    stopConceptWatcher()
    try {
      const refreshed = await getConceptJob(watchedJobId)
      if (!disposed && version === conceptRefreshVersion && activeJob.value?.jobId === watchedJobId) {
        activeJob.value = refreshed
        rememberConceptJob(refreshed)
      }
    } catch {
      if (!disposed && version === conceptRefreshVersion && activeJob.value?.jobId === watchedJobId) {
        activeJob.value = { ...activeJob.value, status: event.status as ConceptJob['status'] }
        rememberConceptJob(activeJob.value)
      }
    }
  }
}

function onConceptDialogClose(event: Event) {
  if (!focusResultsOnClose) return
  event.preventDefault()
  focusResultsOnClose = false
}

function openHistoryJob(job: ConceptJob) {
  if (handingOffIndex.value !== null) return
  if (expandedConceptJobId.value === job.jobId) {
    expandedConceptJobId.value = null
    return
  }
  expandedConceptJobId.value = job.jobId
  showConceptJob(job)
}

async function refreshActiveJob() {
  const job = activeJob.value
  if (!job || pollingJob === job) return
  pollingJob = job
  try {
    const refreshed = await getConceptJob(job.jobId)
    if (disposed || activeJob.value !== job) return
    activeJob.value = refreshed
    rememberConceptJob(refreshed)
    conceptJobError.value = ''
    if (!isConceptInProgress(refreshed)) stopConceptWatcher()
  } catch {
    if (!disposed && activeJob.value === job) conceptJobError.value = t('designStudio.conceptLoadError')
  } finally {
    if (pollingJob === job) pollingJob = null
  }
}

async function chooseConcept(index: number) {
  const job = activeJob.value
  if (job?.status !== 'succeeded' && job?.status !== 'partially_succeeded') return
  if (handingOffIndex.value !== null || draftLoading.value || draftLoadFailed.value || planSubmitting.value) return
  if (currentDraft.value) { existingPlanOpen.value = true; return }
  handingOffIndex.value = index
  conceptJobError.value = ''
  try {
    await selectConceptResult(job.jobId, 0, index)
    const selectedJob = await getConceptJob(job.jobId)
    if (disposed || activeJob.value?.jobId !== job.jobId) return
    activeJob.value = selectedJob
    rememberConceptJob(selectedJob)
    const selectedResult = selectedJob.results.find(result => result.index === index)
    if (!selectedResult || !selectedJob.selectedAssetId) throw new Error('Selected concept is unavailable')
    resetReferenceDialog()
    refAssetIds.value = [selectedJob.selectedAssetId]
    refPreviews.value = [selectedResult.imageUrl]
    refFiles.value = [null]
    const { area: jobArea, width, depth, height } = selectedJob.input
    estimatedSize.value = width == null || depth == null
    const inferredWidth = width ?? (depth
      ? jobArea / depth
      : Math.min(24, jobArea / minSize, Math.max(minSize, Math.sqrt(jobArea * 2))))
    const inferredDepth = depth ?? jobArea / inferredWidth
    referenceWidth.value = String(Number(inferredWidth.toFixed(3)))
    referenceDepth.value = String(Number(inferredDepth.toFixed(3)))
    referenceHeight.value = String(height)
    referenceOpen.value = true
  } catch {
    conceptJobError.value = t('designStudio.conceptSelectionError')
  } finally {
    handingOffIndex.value = null
  }
}

function resetReferenceDialog() {
  uploadVersion++
  editingDraftId.value = ''
  estimatedSize.value = false
  referenceUploadBusy.value = false
  for (const p of refPreviews.value) if (p.startsWith('blob:')) URL.revokeObjectURL(p)
  refFiles.value = []
  refAssetIds.value = []
  refPreviews.value = []
  planError.value = ''
  storageCorner.value = 'auto'
}

function openReferenceDialog() {
  if (!ensureSignedIn() || draftLoading.value || draftLoadFailed.value || planSubmitting.value) return
  if (currentDraft.value) { existingPlanOpen.value = true; return }
  resetReferenceDialog()
  referenceWidth.value = width.value || '6'
  referenceDepth.value = depth.value || '3'
  referenceHeight.value = height.value || '2.5'
  referenceOpen.value = true
}

async function chooseReferenceFiles(newFiles: File[]) {
  const version = ++uploadVersion
  const allowed = ['image/jpeg', 'image/png', 'image/webp']
  const valid = newFiles.filter(f => allowed.includes(f.type) && f.size <= 30 * 1024 * 1024)
  if (valid.length < newFiles.length) {
    planError.value = t('designStudio.conceptInvalidImage')
    if (!valid.length) return
  }
  const deduped = valid.filter(f => !refFiles.value.some(e => e?.name === f.name && e.size === f.size))
  if (!deduped.length) return
  const toAdd = deduped.slice(0, 6 - refFiles.value.length)
  if (!toAdd.length) return
  const start = refFiles.value.length
  refFiles.value.push(...toAdd)
  refPreviews.value.push(...toAdd.map(f => URL.createObjectURL(f)))
  referenceUploadBusy.value = true
  planError.value = ''
  try {
    const uploaded = await Promise.all(toAdd.map(uploadConceptReference))
    if (disposed || version !== uploadVersion) return
    uploaded.forEach((asset, i) => {
      const idx = start + i
      const prev = refPreviews.value[idx]
      if (prev?.startsWith('blob:')) URL.revokeObjectURL(prev)
      refPreviews.value[idx] = asset.previewUrl
    })
    refAssetIds.value.push(...uploaded.map(a => a.assetId))
  } catch (failure) {
    if (disposed || version !== uploadVersion) return
    const failedPreviews = refPreviews.value.splice(start)
    for (const p of failedPreviews) if (p.startsWith('blob:')) URL.revokeObjectURL(p)
    refFiles.value.splice(start)
    planError.value = referenceUploadError(failure)
  } finally {
    if (version === uploadVersion) referenceUploadBusy.value = false
  }
}

function removeReferenceFile(index: number) {
  const preview = refPreviews.value[index]
  if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview)
  refFiles.value.splice(index, 1)
  refPreviews.value.splice(index, 1)
  refAssetIds.value.splice(index, 1)
  planError.value = ''
}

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

function openPlan(id: string) {
  referenceOpen.value = false
  void router.push({ path: editorPath(id), query: { view: 'layout', generated: '1', from: props.historyTab ? 'concepts' : undefined } })
}

function resumePlan() {
  const draft = currentDraft.value
  if (!draft || draftLoading.value || draftLoadFailed.value) return
  existingPlanOpen.value = false
  if (draft.layoutJob?.status === 'succeeded') return openPlan(draft.designId)
  if (!draft.layoutJob || !draft.generationInput) {
    if (draft.layout) void router.push({ path: editorPath(draft.designId), query: { view: 'layout' } })
    return
  }
  resetReferenceDialog()
  editingDraftId.value = draft.designId
  refAssetIds.value = [...draft.referenceAssetIds]
  refPreviews.value = [...draft.referenceUrls]
  refFiles.value = draft.referenceAssetIds.map(() => null)
  const dimensions = draft.generationInput
  referenceWidth.value = String(dimensions.width)
  referenceDepth.value = String(dimensions.depth)
  referenceHeight.value = String(dimensions.height)
  storageCorner.value = dimensions.storageCorner || 'auto'
  referenceOpen.value = true
}

async function cancelPlan() {
  planError.value = ''
  try {
    await layoutDraft.cancel()
  } catch {
    planError.value = t('designStudio.planCancelFailed')
  }
}

async function generatePlan() {
  if (planBusy.value || !refAssetIds.value.length || refAssetIds.value.length !== refPreviews.value.length) return
  if (currentDraft.value && editingDraftId.value !== currentDraft.value.designId) return resumePlan()
  planError.value = ''
  const conceptJobId = activeJob.value?.selectedAssetId && refAssetIds.value.includes(activeJob.value.selectedAssetId)
    ? activeJob.value.jobId : undefined
  try {
    await layoutDraft.submit(refAssetIds.value, {
      width: Number(referenceWidth.value),
      depth: Number(referenceDepth.value),
      height: Number(referenceHeight.value),
      storageCorner: storageCorner.value === 'auto' ? '' : storageCorner.value,
    }, conceptJobId)
    editingDraftId.value = currentDraft.value?.designId ?? ''
  } catch (failure) {
    const response = failure as { data?: { error?: { reason?: string } }; reason?: string }
    const reason = response.data?.error?.reason ?? response.reason
    if (reason?.startsWith('DESIGN_DRAFT_')) {
      editingDraftId.value = ''
      planError.value = t('designStudio.planExists')
    } else {
      planError.value = reason?.startsWith('BOOTH_PLAN_') ? boothPlanErrorMessage(reason) : t('designStudio.planSubmitFailed')
    }
  }
}

function jobStatusLabel(job: ConceptJob) {
  if (isConceptInProgress(job)) return t('designStudio.conceptProgress', { ready: job.results.length, total: conceptIndexes.length })
  if (job.status === 'failed') return t('designStudio.generationFailed')
  return job.status === 'partially_succeeded' ? t('designStudio.partialResults') : t('designStudio.generationComplete')
}

function selectConceptButtonLabel(index: number) {
  if (handingOffIndex.value === index) return t('designStudio.handoffLoading')
  return activeJob.value?.selected?.index === index ? t('designStudio.selected') : t('designStudio.selectResult')
}

function ensureSignedIn() {
  if (authStore.isLoggedIn) return true
  void router.push({ path: '/login', query: { redirect: router.currentRoute.value.fullPath } })
  return false
}

function openConceptDialog() {
  if (!ensureSignedIn()) return
  area.value = '18'
  height.value = '2.5'
  description.value = ''
  width.value = ''
  depth.value = ''
  clearReference()
  conceptOpen.value = true
}

function refillConceptJob(job: ConceptJob) {
  if (!ensureSignedIn()) return
  area.value = String(job.input.area)
  height.value = String(job.input.height)
  description.value = job.input.description
  width.value = job.input.width ? String(job.input.width) : ''
  depth.value = job.input.depth ? String(job.input.depth) : ''
  clearReference()
  conceptOpen.value = true
}

// --- Canvas Artwork Functions ---
function refillCanvasJob(jobId: string) {
  if (!ensureSignedIn()) return
  const item = canvasJobHistory.value.find(j => j.jobId === jobId)
  canvasPhase.value = 'form'
  canvasPrompt.value = item?.prompt ?? ''
  canvasError.value = ''
  canvasOpen.value = true
}

function openCanvasDialog() {
  if (!ensureSignedIn()) return
  canvasPhase.value = 'form'
  canvasPrompt.value = ''
  canvasError.value = ''
  canvasOpen.value = true
}

const canvasWatcher = useAsyncJob({
  ...backgroundJobEvents,
  shouldRefresh: event => shouldRefreshGeneration(canvasActiveJob.value, event),
  onData(job) {
    historyError.value = ''
    canvasActiveJob.value = job
    canvasJobDetails.value[job.jobId] = job
    rememberCanvasJob(job)
    if (backgroundJobEvents.isPending(job)) return
    if (canvasOpen.value && canvasPhase.value === 'generating') {
      canvasPhase.value = job.status === 'failed' ? 'form' : 'results'
      if (job.status === 'failed') canvasError.value = t('designStudio.canvasFailed')
    }
    void listDesignBackgroundJobs().then(({ items }) => {
      if (!disposed && canvasActiveJob.value?.jobId === job.jobId) canvasJobHistory.value = items
    }).catch(() => { historyError.value = t('designStudio.canvasLoadError') })
  },
  onError() { historyError.value = t('designStudio.canvasLoadError') },
})

async function generateDesignBackground() {
  const prompt = canvasPrompt.value.trim()
  if (!prompt || canvasSubmitting.value || !capabilitiesLoaded.value) return
  canvasSubmitting.value = true
  canvasError.value = ''
  try {
    const offerResult = await createDesignBackgroundOffer(prompt)
    if (!offerResult.available) throw Object.assign(new Error(), { reason: 'MODEL_UNAVAILABLE' })
    canvasUnitCredits.value = offerResult.offer.unitCredits
    const requestKey = crypto.randomUUID()
    const { jobId } = await submitDesignBackgroundJob(prompt, requestKey, offerResult.offer.id)
    canvasActiveJob.value = await getDesignBackgroundJob(jobId)
    canvasJobDetails.value[jobId] = canvasActiveJob.value
    expandedCanvasJobId.value = jobId
    rememberCanvasJob(canvasActiveJob.value, new Date().toISOString())
    canvasPhase.value = backgroundJobEvents.isPending(canvasActiveJob.value) ? 'generating' : 'results'
    canvasOpen.value = false
    canvasWatcher.startWithData(jobId, canvasActiveJob.value)
  } catch (err) {
    const e = err as { reason?: string; data?: { error?: { reason?: string } } } | null
    const reason = e?.reason ?? e?.data?.error?.reason
    canvasError.value = reason === 'MODEL_UNAVAILABLE'
      ? t('designStudio.canvasUnavailable')
      : t('designStudio.canvasSubmitError')
  } finally {
    canvasSubmitting.value = false
  }
}

function useCanvas(jobId: string) {
  targetJob.value = jobId
}

function canvasDirectionLabel(direction: string) {
  const map: Record<string, string> = {
    front: t('designStudio.canvasDirectionFront'),
    back: t('designStudio.canvasDirectionBack'),
    left: t('designStudio.canvasDirectionLeft'),
    right: t('designStudio.canvasDirectionRight'),
  }
  return map[direction] ?? direction
}

function canvasStatusLabel(status: string) {
  if (['pending', 'queued', 'running', 'settling'].includes(status)) return t('designStudio.canvasGenerating')
  if (status === 'failed') return t('designStudio.canvasFailed')
  return status === 'partially_succeeded' ? t('designStudio.canvasPartialResults') : t('designStudio.canvasSucceeded')
}

function rememberCanvasJob(job: DesignBackgroundJob, createdAt?: string) {
  const existing = canvasJobHistory.value.find(item => item.jobId === job.jobId)
  canvasJobHistory.value = [
    {
      jobId: job.jobId,
      status: job.status,
      deliveryStatus: job.deliveryStatus,
      createdAt: createdAt ?? existing?.createdAt ?? new Date().toISOString(),
      prompt: existing?.prompt,
    },
    ...canvasJobHistory.value.filter(item => item.jobId !== job.jobId),
  ].slice(0, 30)
}

const canvasRequests = new Map<string, Promise<void>>()
const previewErrors = ref(new Set<string>())

function loadCanvasDetails(jobId: string) {
  const pending = canvasRequests.get(jobId)
  if (pending) return pending
  const request = getDesignBackgroundJob(jobId).then(job => {
    if (!disposed) canvasJobDetails.value[jobId] = job
    previewErrors.value.delete(jobId)
  }).finally(() => canvasRequests.delete(jobId))
  canvasRequests.set(jobId, request)
  return request
}

async function loadCanvasPreview(jobId: string) {
  if (canvasJobDetails.value[jobId]) return
  try {
    await loadCanvasDetails(jobId)
  } catch {
    previewErrors.value.add(jobId)
  }
}

async function toggleCanvasJob(jobId: string) {
  if (expandedCanvasJobId.value === jobId) {
    expandedCanvasJobId.value = null
    return
  }
  expandedCanvasJobId.value = jobId
  canvasError.value = ''
  try {
    await loadCanvasDetails(jobId)
  } catch {
    canvasError.value = t('designStudio.canvasLoadError')
  }
}
</script>

<template>
  <component :is="historyTab ? 'div' : MainLayout">
    <component :is="historyTab ? 'div' : 'main'" :id="historyTab ? undefined : 'main-content'" :class="{ 'design-page': !historyTab }">

      <header v-if="!historyTab" class="design-header">
        <h1>{{ t(artMode ? 'designStudio.canvasTitle' : 'designStudio.heading') }}</h1>
        <p class="design-intro">{{ t(artMode ? 'designStudio.canvasDialogDescription' : 'designStudio.intro') }}</p>
      </header>

      <Button v-if="artMode && !historyTab" @click="openCanvasDialog">{{ t('designStudio.canvasAction') }}<Wand2 class="size-4" /></Button>
      <div v-if="draftLoadFailed" class="flex flex-wrap items-center gap-3">
        <p role="alert" class="design-error">{{ t('designStudio.planLoadFailed') }}</p>
        <Button variant="outline" @click="layoutDraft.load()">{{ t('common.retry') }}</Button>
      </div>
      <section v-else-if="currentDraft" class="design-reference-preview flex-wrap" data-layout-draft>
        <img v-if="currentDraft.referenceUrls[0]" :src="currentDraft.referenceUrls[0]" :alt="t('designStudio.referencePreviewAlt')" />
        <div class="flex-1">
          <strong class="text-foreground">{{ currentDraft.name || t('designStudio.currentPlan') }}</strong>
          <p v-if="currentDraft.generationInput">{{ currentDraft.generationInput.width }} × {{ currentDraft.generationInput.depth }} × {{ currentDraft.generationInput.height }} m</p>
          <p role="status">{{ planStage }}</p>
        </div>
        <Button v-if="planJob || currentDraft.layout" variant="outline" :disabled="draftLoading || planSubmitting" @click="resumePlan">
          {{ t(running ? 'designStudio.viewProgress' : 'designStudio.resumePlan') }}
        </Button>
      </section>
      <section v-if="!historyTab && !artMode" class="design-options" :aria-label="t('designStudio.heading')">
        <article class="design-option design-option--reference">
          <div class="design-option__icon"><ImagePlus class="size-5" aria-hidden="true" /></div>
          <p class="design-option__eyebrow">{{ t('designStudio.referenceEyebrow') }}</p>
          <h2>{{ t('designStudio.referenceTitle') }}</h2>
          <p>{{ t('designStudio.referenceDescription') }}</p>
          <ul><li>{{ t('designStudio.referenceFeatureOne') }}</li><li>{{ t('designStudio.referenceFeatureTwo') }}</li></ul>
          <Button class="design-option__button" :disabled="draftLoading || draftLoadFailed || planSubmitting" @click="openReferenceDialog">{{ t('designStudio.referenceAction') }}<Ruler class="size-4" aria-hidden="true" /></Button>
        </article>

        <article class="design-option design-option--concept">
          <div class="design-option__icon"><Sparkles class="size-5" aria-hidden="true" /></div>
          <p class="design-option__eyebrow">{{ t('designStudio.conceptEyebrow') }}</p>
          <h2>{{ t('designStudio.conceptTitle') }}</h2>
          <p>{{ t('designStudio.conceptDescription') }}</p>
          <ul><li>{{ t('designStudio.conceptFeatureOne') }}</li><li>{{ t('designStudio.conceptFeatureTwo') }}</li></ul>
          <Button class="design-option__button" :disabled="!capabilitiesLoaded" @click="openConceptDialog">
            {{ t('designStudio.conceptAction') }}<Sparkles class="size-4" aria-hidden="true" />
          </Button>
        </article>

        <article class="design-option design-option--blank">
          <div class="design-option__icon"><PencilRuler class="size-5" aria-hidden="true" /></div>
          <p class="design-option__eyebrow">{{ t('designStudio.blankEyebrow') }}</p>
          <h2>{{ t('designStudio.blankTitle') }}</h2>
          <p>{{ t('designStudio.blankDescription') }}</p>
          <ul><li>{{ t('designStudio.blankFeatureOne') }}</li><li>{{ t('designStudio.blankFeatureTwo') }}</li></ul>
          <Button as-child class="design-option__button">
            <RouterLink to="/editor/new?view=layout&fresh=1&blank=1">
              {{ t('designStudio.blankAction') }}<PencilRuler class="size-4" aria-hidden="true" />
            </RouterLink>
          </Button>
        </article>
      </section>

      <Dialog v-model:open="conceptOpen">
        <DialogContent class="design-dialog" @close-auto-focus="onConceptDialogClose">
          <DialogHeader>
            <DialogTitle>{{ t('designStudio.dialogTitle') }}</DialogTitle>
            <DialogDescription>{{ t('designStudio.dialogDescription') }}</DialogDescription>
          </DialogHeader>
          <form class="design-form" @submit.prevent="generateConcepts">
            <div class="design-fields design-fields--two">
              <label>{{ t('designStudio.areaLabel') }}<Input v-model="area" type="number" min="1" max="576" step="0.001" required /></label>
              <label>{{ t('designStudio.heightLabel') }}<Input v-model="height" type="number" min="0.511" max="6" step="0.001" required /></label>
            </div>
            <label class="design-field">{{ t('designStudio.descriptionLabel') }}
              <Textarea v-model="description" maxlength="300" rows="3" :placeholder="t('designStudio.descriptionPlaceholder')" />
              <small>{{ description.length }}/300</small>
            </label>
            <label class="design-field">{{ t('designStudio.conceptReferenceLabel') }}
              <FileUpload :key="reference ? 'selected' : 'empty'" accept="image/jpeg,image/png,image/webp" :max-files="1" :disabled="uploadBusy" :label="t('designStudio.uploadReference')" :hint="t('designStudio.referenceHint')" @select="(files) => chooseFile(files[0]!)" />
            </label>
            <div v-if="referenceUrl" class="design-reference-preview">
              <img :src="referenceUrl" :alt="t('designStudio.referencePreviewAlt')" />
              <span>{{ reference?.name }}</span>
              <Button type="button" variant="ghost" size="icon" :disabled="uploadBusy" :aria-label="t('designStudio.removeReference')" @click="clearReference"><X class="size-4" /></Button>
            </div>
            <details class="design-dimensions">
              <summary><ChevronDown class="design-dimensions__icon" aria-hidden="true" />{{ t('designStudio.dimensionsOptional') }}</summary>
              <div class="design-fields design-fields--two">
                <label>{{ t('designStudio.widthLabel') }}<Input v-model="width" type="number" :min="minSize" max="24" step="0.001" /></label>
                <label>{{ t('designStudio.depthLabel') }}<Input v-model="depth" type="number" :min="minSize" max="24" step="0.001" /></label>
              </div>
            </details>
            <p v-if="unitCredits !== null" class="design-unavailable">{{ t('designStudio.creditPrice', { unit: unitCredits, total: unitCredits * 3 }) }}</p>
            <p v-if="capabilitiesLoaded && !liveGenerationAvailable" class="design-unavailable" role="status">{{ t('designStudio.conceptLiveUnavailable') }}</p>
            <p v-if="error" class="design-error" role="alert">{{ error }}</p>
            <div class="design-dialog-footer">
              <Button type="button" variant="outline" @click="conceptOpen = false">{{ t('common.close') }}</Button>
              <Button type="submit" :disabled="!capabilitiesLoaded || !liveGenerationAvailable || uploadBusy || submitting">{{ submitting ? t('designStudio.generating') : t('designStudio.generate') }}<Sparkles class="size-4" aria-hidden="true" /></Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog v-model:open="existingPlanOpen">
        <DialogContent v-if="currentDraft">
          <DialogHeader>
            <DialogTitle>{{ t('designStudio.planExists') }}</DialogTitle>
            <DialogDescription>{{ currentDraft.name || t('designStudio.currentPlan') }} · {{ planStage }}</DialogDescription>
          </DialogHeader>
          <div class="flex justify-end gap-2">
            <Button variant="outline" @click="existingPlanOpen = false">{{ t('common.close') }}</Button>
            <Button v-if="planJob || currentDraft.layout" :disabled="draftLoading || draftLoadFailed" @click="resumePlan">
              {{ t(running ? 'designStudio.viewProgress' : 'designStudio.resumePlan') }}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog v-model:open="referenceOpen">
        <DialogContent class="design-dialog design-dialog--results">
          <DialogHeader>
            <DialogTitle>{{ t('designStudio.referenceDialogTitle') }}</DialogTitle>
            <DialogDescription>{{ t('designStudio.referenceDialogDescription') }}</DialogDescription>
          </DialogHeader>
          <form class="design-form" @submit.prevent="generatePlan">
            <label class="design-field">{{ t('designStudio.referenceLabel') }}
              <FileUpload multiple :max-files="6" accept="image/jpeg,image/png,image/webp" :disabled="referenceUploadBusy || planBusy" :label="t('designStudio.uploadReference')" :hint="t('designStudio.referenceHint')" @select="chooseReferenceFiles" />
            </label>
            <div v-if="refPreviews.length" class="design-reference-grid">
              <div v-for="(preview, i) in refPreviews" :key="preview" class="design-reference-thumb">
                <img :src="preview" :alt="t('designStudio.referencePreviewAlt')" />
                <Button v-if="!currentDraft?.conceptJobId || i !== 0" type="button" variant="secondary" size="icon" :disabled="referenceUploadBusy || planBusy" class="design-reference-thumb__remove" :aria-label="t('designStudio.removeReference')" @click="removeReferenceFile(i)"><X class="size-3" /></Button>
              </div>
            </div>
            <details open class="design-dimensions">
              <summary><ChevronDown class="design-dimensions__icon" aria-hidden="true" />{{ t('designStudio.confirmDimensions') }}</summary>
              <p v-if="estimatedSize" class="text-sm text-muted-foreground">{{ t('designStudio.areaEstimated') }}</p>
              <div class="design-fields design-fields--two">
                <label>{{ t('designStudio.widthLabel') }}<Input v-model="referenceWidth" :disabled="planBusy" type="number" :min="minSize" max="24" step="0.001" required /></label>
                <label>{{ t('designStudio.depthLabel') }}<Input v-model="referenceDepth" :disabled="planBusy" type="number" :min="minSize" max="24" step="0.001" required /></label>
                <label>{{ t('designStudio.heightLabel') }}<Input v-model="referenceHeight" :disabled="planBusy" type="number" min="0.511" max="6" step="0.001" required /></label>
                <label>{{ t('designStudio.storageCornerLabel') }}
                  <Select v-model="storageCorner" :disabled="planBusy">
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">{{ t('designStudio.storageCornerAuto') }}</SelectItem>
                      <SelectItem value="rear-left">{{ t('designStudio.storageRearLeft') }}</SelectItem>
                      <SelectItem value="rear-right">{{ t('designStudio.storageRearRight') }}</SelectItem>
                      <SelectItem value="front-left">{{ t('designStudio.storageFrontLeft') }}</SelectItem>
                      <SelectItem value="front-right">{{ t('designStudio.storageFrontRight') }}</SelectItem>
                    </SelectContent>
                  </Select>
                </label>
              </div>
            </details>
            <p v-if="planError" class="design-error" role="alert">{{ planError }}</p>
            <p v-if="draftLoadFailed" role="alert" class="design-error">{{ t('designStudio.planLoadFailed') }}</p>
            <p v-else-if="!planError && (planBusy || planJob)" class="design-unavailable" role="status">{{ planStage }}</p>
            <div class="design-dialog-footer">
              <Button type="button" variant="outline" @click="referenceOpen = false">{{ t('common.close') }}</Button>
              <p v-if="capabilitiesLoaded && !planGenerationAvailable" class="design-unavailable">{{ t('designStudio.planModelUnavailable') }}</p>
              <Button v-if="draftLoadFailed" type="button" variant="outline" @click="layoutDraft.load()">{{ t('common.retry') }}</Button>
              <Button v-else-if="currentDraft && (currentDraft.designId !== editingDraftId || planJob?.status === 'succeeded')" type="button" @click="resumePlan">{{ t('designStudio.resumePlan') }}</Button>
              <Button v-else-if="running" type="button" variant="outline" :disabled="cancelling" @click="cancelPlan">{{ t('designStudio.cancelPlan') }}</Button>
              <Button v-else type="submit" :disabled="draftLoading || !planGenerationAvailable || referenceUploadBusy || planBusy || !refAssetIds.length || refAssetIds.length !== refPreviews.length">
                {{ t(planBusy ? 'designStudio.planSubmitting' : planJob ? 'designStudio.retryPlan' : 'designStudio.generatePlan') }}<Ruler class="size-4" aria-hidden="true" />
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <div v-if="historyError" class="mt-4 flex flex-wrap items-center gap-3">
        <p role="alert" class="design-error">{{ historyError }}</p>
        <Button variant="outline" @click="loadHistory">{{ t('common.retry') }}</Button>
      </div>
      <p v-else-if="!capabilitiesLoaded && (historyTab || artMode)" role="status">{{ t('designStudio.historyLoading') }}</p>
      <p v-else-if="(historyTab || artMode) && !(artMode ? canvasJobHistory.length : recentJobs.length)" class="mt-6 text-muted-foreground">{{ t('designStudio.historyEmpty') }}</p>

      <section v-if="recentJobs.length && !artMode" class="design-history">
        <h2 v-if="!historyTab">{{ t('designStudio.historyTitle') }}</h2>
        <div class="design-history__list">
          <ExpandableTaskItem
            v-for="job in recentJobs"
            :key="job.jobId"
            :title="`${job.input.area} m²`"
            :details="new Date(job.createdAt).toLocaleString()"
            :status="jobStatusLabel(job)"
            :expanded="expandedConceptJobId === job.jobId && activeJob?.jobId === job.jobId"
            :content-id="`concept-task-${job.jobId}`"
            @toggle="openHistoryJob(job)"
          >
            <template #preview>
              <HistoryPreviews
                :images="job.results.map(result => ({
                  src: result.imageUrl,
                  label: t('designStudio.conceptNumber', { number: result.index + 1 }),
                }))"
                @preview="selectedImage = $event"
              />
            </template>
            <template v-if="activeJob?.jobId === job.jobId">
              <div class="design-task-results">
                <div class="design-task-results__heading">
                  <h3>{{ t('designStudio.resultsHeading') }}</h3>
                  <span v-if="conceptInProgress">{{ t('designStudio.generatingDetail') }}</span>
                  <span v-else-if="activeJob.status !== 'failed'">{{ t('designStudio.dialogResultsDesc') }}</span>
                </div>
                <div :key="activeJob.jobId" class="design-results__grid">
                  <article v-for="{ index, result, direction } in conceptSlots" :key="index" class="design-result" :class="{ 'design-result--selected': activeJob.selected?.index === index }">
                    <h4 class="design-result__label">{{ t('designStudio.conceptNumber', { number: index + 1 }) }}</h4>
                    <button v-if="result" class="design-result__image" type="button" :aria-label="t('designStudio.enlargeConceptNumber', { number: index + 1 })" @click="selectedImage = result.imageUrl">
                      <img
                        :src="loadedConceptImages[index] ?? result.imageUrl"
                        :alt="t('designStudio.resultAlt', { number: index + 1, theme: result.theme })"
                        @load="loadedConceptImages[index] = ($event.currentTarget as HTMLImageElement).getAttribute('src') ?? undefined"
                        @error="delete loadedConceptImages[index]"
                      />
                      <span><ZoomIn class="size-4" aria-hidden="true" />{{ t('designStudio.enlargeResult') }}</span>
                    </button>
                    <div v-else class="design-result__placeholder">
                      <Loader2 v-if="isConceptDirectionLoading(direction)" class="size-6 motion-safe:animate-spin" aria-hidden="true" />
                      <ImageOff v-else class="size-6" aria-hidden="true" />
                    </div>
                    <div class="design-result__footer">
                      <Button v-if="result" size="sm" :variant="activeJob.selected?.index === index ? 'secondary' : 'default'" :disabled="conceptInProgress || handingOffIndex !== null || draftLoading || draftLoadFailed || planSubmitting" @click="chooseConcept(index)">
                        {{ selectConceptButtonLabel(index) }}
                      </Button>
                      <span v-else>{{ direction?.status === 'failed' ? t('designStudio.conceptDirectionFailed') : isConceptDirectionLoading(direction) ? t('designStudio.generating') : t('designStudio.conceptNotGenerated') }}</span>
                    </div>
                  </article>
                </div>
                <p v-if="conceptJobError" class="design-error mt-4" role="alert">{{ conceptJobError }}</p>
                <div v-if="!conceptInProgress" class="design-dialog-footer mt-4">
                  <Button variant="outline" @click="refillConceptJob(activeJob!)">{{ t('designStudio.dialogRetry') }}</Button>
                </div>
              </div>
            </template>
          </ExpandableTaskItem>
        </div>
      </section>

      <!-- Canvas Artwork Dialog -->
      <Dialog v-model:open="canvasOpen">
        <DialogContent class="design-dialog design-dialog--results">
          <DialogHeader>
            <DialogTitle>{{ t('designStudio.canvasDialogTitle') }}</DialogTitle>
            <DialogDescription>{{ t('designStudio.canvasDialogDescription') }}</DialogDescription>
          </DialogHeader>
          <form v-if="canvasPhase === 'form'" class="design-form" @submit.prevent="generateDesignBackground">
            <label class="design-field">{{ t('designStudio.canvasPromptLabel') }}
              <Textarea v-model="canvasPrompt" maxlength="500" rows="4" :placeholder="t('designStudio.canvasPromptPlaceholder')" required />
              <small>{{ canvasPrompt.length }}/500</small>
            </label>
            <p v-if="canvasUnitCredits !== null" class="design-unavailable">{{ t('designStudio.canvasCreditPrice', { unit: canvasUnitCredits, total: (canvasUnitCredits ?? 0) * 4 }) }}</p>
            <p v-if="canvasError" class="design-error" role="alert">{{ canvasError }}</p>
            <div class="design-dialog-footer">
              <Button type="button" variant="outline" @click="canvasOpen = false">{{ t('common.close') }}</Button>
              <Button type="submit" :disabled="!canvasPrompt.trim() || canvasSubmitting || !capabilitiesLoaded">
                {{ canvasSubmitting ? t('designStudio.canvasGenerating') : t('designStudio.canvasGenerate') }}
                <Wand2 class="size-4" aria-hidden="true" />
              </Button>
            </div>
          </form>
          <div v-else-if="canvasPhase === 'results' && canvasActiveJob">
            <div class="design-canvas-grid">
              <div v-for="dir in canvasActiveJob.directions" :key="dir.direction" class="design-canvas-direction">
                <div class="design-canvas-direction__label">
                  <span>{{ canvasDirectionLabel(dir.direction) }}</span>
                </div>
                <div v-if="dir.previewUrl" class="design-canvas-direction__image">
                  <button type="button" @click="selectedImage = dir.previewUrl ?? null" class="design-result__image">
                    <img :src="dir.previewUrl" :alt="canvasDirectionLabel(dir.direction)" />
                    <span><ZoomIn class="size-4" aria-hidden="true" />{{ t('designStudio.enlargeResult') }}</span>
                  </button>
                </div>
                <div v-else class="design-canvas-direction__placeholder">
                  <p class="text-xs text-muted-foreground">{{ dir.reason ?? t('designStudio.canvasGenerating') }}</p>
                </div>
              </div>
            </div>
            <p v-if="canvasError" class="design-error mt-2" role="alert">{{ canvasError }}</p>
            <div class="design-dialog-footer mt-4">
              <Button variant="outline" @click="canvasPhase = 'form'; canvasError = ''">{{ t('designStudio.dialogRetry') }}</Button>
              <Button v-if="canvasActiveJob.directions.some(item => item.previewUrl)" @click="useCanvas(canvasActiveJob.jobId)">{{ t('aiWorkbench.applyArtwork') }}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <!-- Canvas Artwork History -->
      <section v-if="canvasJobHistory.length && artMode" class="design-history design-canvas-history">
        <h2 v-if="!historyTab">{{ t('designStudio.canvasHistoryTitle') }}</h2>
        <div class="design-history__list">
          <ExpandableTaskItem
            v-for="job in canvasJobHistory"
            :key="job.jobId"
            :title="job.prompt || t('designStudio.canvasTitle')"
            :details="new Date(job.createdAt).toLocaleString()"
            :status="canvasStatusLabel(job.status)"
            :expanded="expandedCanvasJobId === job.jobId"
            :content-id="`canvas-task-${job.jobId}`"
            @toggle="toggleCanvasJob(job.jobId)"
          >
            <template v-if="['succeeded', 'partially_succeeded'].includes(job.status)" #preview>
              <p v-if="previewErrors.has(job.jobId)" class="design-error px-4 pb-4">{{ t('designStudio.canvasLoadError') }}</p>
              <HistoryPreviews
                v-else
                background
                :images="canvasJobDetails[job.jobId]?.directions.flatMap(dir => dir.previewUrl
                  ? [{ src: dir.previewUrl, label: canvasDirectionLabel(dir.direction) }]
                  : [])"
                @load="loadCanvasPreview(job.jobId)"
                @preview="selectedImage = $event"
              />
            </template>
            <template v-if="expandedCanvasJobId === job.jobId && canvasJobDetails[job.jobId]">
              <div class="design-canvas-grid">
                <div v-for="dir in canvasJobDetails[job.jobId]?.directions" :key="dir.direction" class="design-canvas-direction">
                  <div class="design-canvas-direction__label">
                    <span>{{ canvasDirectionLabel(dir.direction) }}</span>
                    <span v-if="!dir.previewUrl && dir.status !== 'failed'" class="design-canvas-direction__status">{{ t('designStudio.canvasGenerating') }}</span>
                  </div>
                  <div v-if="dir.previewUrl" class="design-canvas-direction__image">
                    <button type="button" @click="selectedImage = dir.previewUrl ?? null" class="design-result__image">
                      <img :src="dir.previewUrl" :alt="canvasDirectionLabel(dir.direction)" />
                      <span><ZoomIn class="size-4" aria-hidden="true" />{{ t('designStudio.enlargeResult') }}</span>
                    </button>
                  </div>
                  <div v-else-if="dir.status === 'failed'" class="design-canvas-direction__placeholder">
                    <p class="text-xs text-muted-foreground">{{ dir.reason ?? t('designStudio.canvasFailed') }}</p>
                  </div>
                  <div v-else class="design-canvas-direction__placeholder design-canvas-direction__placeholder--loading">
                    <Loader2 class="size-6 animate-spin text-muted-foreground" aria-hidden="true" />
                  </div>
                </div>
              </div>
              <p v-if="canvasError" class="design-error mt-2" role="alert">{{ canvasError }}</p>
              <div
                v-if="['succeeded', 'partially_succeeded', 'failed'].includes(canvasJobDetails[job.jobId]?.status ?? '') || canvasJobDetails[job.jobId]?.directions.some(item => item.previewUrl)"
                class="design-dialog-footer mt-4"
              >
                <Button
                  v-if="['succeeded', 'partially_succeeded', 'failed'].includes(canvasJobDetails[job.jobId]?.status ?? '')"
                  variant="outline"
                  @click="refillCanvasJob(job.jobId)"
                >{{ t('designStudio.dialogRetry') }}</Button>
                <Button
                  v-if="canvasJobDetails[job.jobId]?.directions.some(item => item.previewUrl)"
                  @click="useCanvas(job.jobId)"
                >{{ t('aiWorkbench.applyArtwork') }}</Button>
              </div>
            </template>
            <p v-else-if="canvasError" role="alert" class="design-error">{{ canvasError }}</p>
            <p v-else class="design-task-loading" role="status">{{ t('designStudio.canvasGenerating') }}</p>
          </ExpandableTaskItem>
        </div>
      </section>

      <ImageLightbox
        :open="Boolean(selectedImage)"
        :src="selectedImage ?? undefined"
        :title="t('designStudio.resultsHeading')"
        @update:open="(open) => { if (!open) selectedImage = null }"
      />

      <ArtworkTargetDialog v-if="targetJob" :from="historyTab ? 'backgrounds' : undefined" :job-id="targetJob" @close="targetJob = ''" />
    </component>
  </component>
</template>

<style scoped>
.design-page { width: min(100% - 2rem, 1120px); margin: 0 auto; padding: 2rem 0 4rem; }
.design-header { margin: 0 0 2.5rem; }
.design-header h1 { margin: 0; color: hsl(var(--foreground)); font-size: clamp(2.2rem, 5vw, 3.5rem); font-weight: 600; letter-spacing: -.05em; line-height: 1.08; }
.design-intro { max-width: 650px; margin: 1rem 0 0; color: hsl(var(--muted-foreground)); line-height: 1.8; }
.design-options { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1rem; }
.design-option { display: flex; min-height: 380px; flex-direction: column; padding: clamp(1.4rem, 3vw, 2rem); border: 1px solid hsl(var(--border)); border-radius: 1rem; background: hsl(var(--card)); }
.design-option--reference { background: linear-gradient(145deg, hsl(var(--card)), hsl(var(--primary) / .06)); }
.design-option--concept { background: linear-gradient(145deg, hsl(var(--card)), hsl(var(--accent) / .44)); }
.design-option--blank { background: linear-gradient(145deg, hsl(var(--card)), hsl(var(--secondary) / .5)); }
.design-option__icon { display: grid; width: 2.6rem; height: 2.6rem; place-items: center; border-radius: .75rem; background: hsl(var(--primary) / .1); color: hsl(var(--primary)); }
.design-option__eyebrow { margin: 1.8rem 0 .55rem; color: hsl(var(--muted-foreground)); font-size: .65rem; font-weight: 700; letter-spacing: .16em; }
.design-option h2 { margin: 0; color: hsl(var(--foreground)); font-size: 1.55rem; font-weight: 600; letter-spacing: -.035em; }
.design-option > p:not(.design-option__eyebrow) { margin: .75rem 0 0; color: hsl(var(--muted-foreground)); font-size: .9rem; line-height: 1.75; }
.design-option ul { display: grid; gap: .55rem; margin: 1.2rem 0 1.5rem; padding-inline-start: 1.1rem; color: hsl(var(--muted-foreground)); font-size: .82rem; }
.design-option__button { justify-content: space-between; width: 100%; margin-top: auto; }
.design-dialog { max-width: 720px; max-height: min(92vh, 900px); overflow-y: auto; }
.design-dialog--results { max-width: 860px; }
.design-form { display: grid; gap: 1rem; }
.design-fields { display: grid; gap: .7rem; }
.design-fields--two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.design-fields label,.design-field { display: grid; gap: .45rem; color: hsl(var(--foreground)); font-size: .82rem; font-weight: 600; }
.design-fields :deep(input),.design-field :deep(textarea) { background: hsl(var(--background)); font-weight: 400; }
.design-field :deep(textarea) { min-height: 6.25rem; resize: vertical; line-height: 1.55; }
.design-field small { justify-self: end; color: hsl(var(--muted-foreground)); font-weight: 400; }.design-reference-preview { display: flex; align-items: center; gap: .7rem; padding: .5rem; border: 1px solid hsl(var(--border)); border-radius: .6rem; color: hsl(var(--muted-foreground)); font-size: .78rem; }
.design-reference-preview img { width: 54px; height: 48px; border-radius: .35rem; object-fit: cover; }
.design-reference-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; }
.design-reference-thumb { position: relative; }
.design-reference-thumb img { display: block; width: 100%; aspect-ratio: 4 / 3; border: 1px solid hsl(var(--border)); border-radius: .5rem; object-fit: cover; }
.design-reference-thumb__remove { position: absolute !important; top: .3rem; right: .3rem; width: 1.5rem !important; height: 1.5rem !important; padding: 0 !important; opacity: .85; }
.design-reference-preview span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.design-dimensions { padding: .8rem; border: 1px solid hsl(var(--border)); border-radius: .6rem; color: hsl(var(--foreground)); font-size: .8rem; }
.design-dimensions summary { display: flex; align-items: center; gap: .35rem; cursor: pointer; list-style: none; }
.design-dimensions summary::-webkit-details-marker { display: none; }
.design-dimensions__icon { width: 1rem; height: 1rem; flex: 0 0 auto; transition: transform .2s ease; }
.design-dimensions[open] .design-dimensions__icon { transform: rotate(180deg); }
.design-dimensions .design-fields { margin-top: .7rem; }
.design-unavailable { margin: 0; padding: .75rem; border: 1px solid hsl(var(--border)); border-radius: .6rem; color: hsl(var(--muted-foreground)); font-size: .8rem; }
.design-error { margin: 0; color: hsl(var(--destructive)); font-size: .8rem; }
.design-dialog-footer { display: flex; justify-content: flex-end; gap: .6rem; }
.design-results,.design-history { margin-top: 2rem; }
.design-results__heading { display: flex; align-items: flex-end; justify-content: space-between; gap: 1rem; margin-bottom: 1rem; }
.design-results__heading--concept { align-items: baseline; flex-wrap: wrap; gap: .25rem 1rem; }
.design-results__heading h2,.design-history h2 { margin: 0; color: hsl(var(--foreground)); font-size: 1.5rem; font-weight: 600; }
.design-job-status { color: hsl(var(--muted-foreground)); font-size: .82rem; }
.design-history__list { display: grid; gap: .55rem; margin-top: 1rem; }
.design-canvas-history { margin-top: 2rem; }
.design-task-loading { margin: 0; padding-top: .9rem; border-top: 1px solid hsl(var(--border)); color: hsl(var(--muted-foreground)); font-size: .85rem; }
.design-task-results { display: grid; gap: 1rem; padding-top: .9rem; border-top: 1px solid hsl(var(--border)); }
.design-task-results__heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .35rem 1rem; }
.design-task-results__heading h3 { margin: 0; color: hsl(var(--foreground)); font-size: 1.1rem; font-weight: 600; }
.design-task-results__heading span { color: hsl(var(--muted-foreground)); font-size: .8rem; }
.design-results__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); align-items: start; gap: .8rem; }
.design-result { min-width: 0; overflow: hidden; border: 1px solid hsl(var(--border)); border-radius: .8rem; background: hsl(var(--card)); }
.design-result--selected { border-color: hsl(var(--primary)); }
.design-result__label { margin: 0; padding: .65rem .85rem; color: hsl(var(--foreground)); font-size: .875rem; font-weight: 600; }
.design-result__placeholder { display: grid; place-items: center; aspect-ratio: 16/10; background: hsl(var(--muted)); color: hsl(var(--muted-foreground)); }
.design-result__image { position: relative; display: block; width: 100%; aspect-ratio: 16/10; overflow: hidden; border: 0; background: hsl(var(--muted)); padding: 0; cursor: zoom-in; }
.design-result__image img { width: 100%; height: 100%; object-fit: cover; }
.design-result__image > span { position: absolute; right: .6rem; bottom: .6rem; display: flex; align-items: center; gap: .35rem; border-radius: 999px; background: hsl(var(--background) / .9); padding: .35rem .6rem; color: hsl(var(--foreground)); font-size: .7rem; }
.design-result > .design-result__image:focus-visible { outline: 2px solid hsl(var(--ring)); outline-offset: -2px; }
.design-result__footer { display: flex; min-height: 3.5rem; align-items: center; justify-content: flex-end; padding: .625rem .85rem; color: hsl(var(--muted-foreground)); font-size: .875rem; }
.design-canvas-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .75rem; }
.design-canvas-direction { overflow: hidden; border: 1px solid hsl(var(--border)); border-radius: .8rem; background: hsl(var(--card)); }
.design-canvas-direction__label { display: flex; align-items: center; justify-content: space-between; padding: .5rem .75rem; border-bottom: 1px solid hsl(var(--border)); font-size: .78rem; font-weight: 600; }
.design-canvas-direction__status { font-size: .7rem; font-weight: 400; color: hsl(var(--muted-foreground)); }
.design-canvas-direction__image { display: block; }
.design-canvas-direction__placeholder { display: flex; align-items: center; justify-content: center; aspect-ratio: 16/10; padding: 1rem; background: hsl(var(--muted)); }
@media (max-width: 700px) { .design-options { grid-template-columns: 1fr; } .design-option { min-height: 340px; } }
@media (max-width: 700px) { .design-canvas-grid { grid-template-columns: 1fr; } }
@media (max-width: 520px) { .design-fields--two { grid-template-columns: 1fr; } }
</style>
