<script setup lang="ts">
import { overHeightFixtures } from '@/features/design/useLayoutEditing'
import { FRAME_WIDTH_MM, FRAME_THICKNESS_MM, artworkDirection, outOfBoundsArchWalls, productSystemError, defaultWallHeight } from '@/features/design/product-system'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, toRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Download } from 'lucide-vue-next'
import { editorQuery } from '@/router/editor'
import MainLayout from '@/layouts/MainLayout.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FileUpload } from '@/components/ui/file-upload'
import DesignBomPanel from '@/features/design/DesignBomPanel.vue'
import DesignRenderGallery from '@/features/design/DesignRenderGallery.vue'
import DesignPreviewPanel from '@/features/design/DesignPreviewPanel.vue'
import DesignLayoutControls from '@/features/design/DesignLayoutControls.vue'
import DesignWorkbenchEmptyView from '@/features/design/DesignWorkbenchEmptyView.vue'
import DesignWorkbenchPlanView from '@/features/design/DesignWorkbenchPlanView.vue'
import DesignWorkbenchArtView from '@/features/design/DesignWorkbenchArtView.vue'
import DesignWorkbenchFrameworkView from '@/features/design/DesignWorkbenchFrameworkView.vue'
import DesignModelViewer from '@/features/design/DesignModelViewer.vue'
import { useDesign } from '@/features/design/design'
import { shouldRefreshGeneration, useAsyncJob } from '@/composables/useAsyncJob'
import { backgroundJobEvents, modelJobEvents } from '@/services/api/design/job-events'
import { useDesignBom } from '@/features/design/useDesignBom'
import { useAuthStore } from '@/stores/auth'
import { fetchCanvasTemplates } from '@/services/api/design/canvas-templates'
import { getDesignBackgroundJob, type DesignBackgroundJob } from '@/services/api/design/backgrounds'
import { useCredits } from '@/composables/useCredits'
import { useBackgroundGeneration } from '@/features/design/useGenerationRequest'
import GenerationCost from '@/features/design/GenerationCost.vue'
import { buildDesignRenderPayload, downloadDesignGlb, designSourceHash, getLatestDesignModelJob, submitDesignModelJob, type DesignModelJob, type DesignRenderView } from '@/services/api/design/model-jobs'
import { listDesignFixtures, type DesignFixture } from '@/services/api/design/fixtures'

import { DEFAULT_STYLES, paintArtwork, type StyleValue } from '../../../../packages/fs62-artwork'

import DesignEditorHeader, { VIEW_TABS, type ViewTab } from '@/features/design/DesignEditorHeader.vue'

type StyleKey = string

const artworkStyles = ref<Record<string, StyleValue>>(DEFAULT_STYLES)
const router = useRouter()
const route = useRoute()
const auth = useAuthStore()
const { t } = useI18n()
const { fetchBalance } = useCredits()

const { session, revision, sync, layout } = useDesign()
const { config: layoutConfig, brief } = session.draft
const entities = toRef(session.draft, 'entities')
const artConfig = reactive({
  style: 'coast' as StyleKey, source: 'official' as 'official' | 'ai',
  accent: '', brand: '', title: '', subtitle: '', logo: '', product: '',
})
Object.assign(artConfig, session.draft.artwork, { title: brief.theme, subtitle: brief.decor })
// 打开画面页时的控件默认值不能触发草稿写入。
watch(artConfig, () => { session.draft.artwork = artConfig }, { flush: 'sync' })
watch([() => artConfig.title, () => artConfig.subtitle], ([theme, decor]) => Object.assign(brief, { theme, decor }), { flush: 'sync' })
type FaceArtwork = { direction?: string; style?: StyleKey; title?: string; image?: string }
const faceArtwork = reactive<Record<string, FaceArtwork>>({})
Object.assign(faceArtwork, session.draft.faces)
watch(faceArtwork, () => { session.draft.faces = faceArtwork }, { flush: 'sync' })
const artworkFaces = computed(() => entities.value.filter(entity => entity.kind === 'wall'))
const artworkFaceId = computed({
  get() {
    const selected = session.draft.activeFace ?? 'rear-wall'
    return artworkFaces.value.some(face => face.id === selected) ? selected : artworkFaces.value[0]?.id ?? ''
  },
  set(id: string) { session.draft.activeFace = id },
})
const activeFaceArtwork = computed(() => faceArtwork[artworkFaceId.value] ?? {})

// AI 生成背景图状态
const {
  busy: canvasSubmitting, pending: pendingCanvas, confirmation: canvasConfirmation, label: canvasLabel,
  notice: canvasNotice, generate: submitCanvas, cancel: cancelQuote, reset: resetCanvas,
} = useBackgroundGeneration(session.id)
const canvasPrompt = computed({
  get: () => canvasConfirmation.value?.prompt ?? session.draft.prompt ?? '',
  set: value => { session.draft.prompt = value },
})
const canvasError = ref('')
const artworkError = ref('')
const artworkUploadBusy = reactive({ logo: false, product: false, face: false })
const canvasActiveJob = ref<DesignBackgroundJob | null>(null)
const canvasPhase = ref<'idle' | 'generating' | 'done' | 'failed'>('idle')
let disposed = false
const renderBusy = ref(false)
const renderError = ref('')
const renderStatus = ref('')
// 重新生成期间仍展示上一次的效果图，下载时使用对应的任务。
const renderJob = ref<DesignModelJob | null>(null)
const renderImages = computed(() => renderJob.value?.previews ?? {})
const modelJob = ref<DesignModelJob | null>(null)
const structureJob = ref<DesignModelJob | null>(null)
const displayedModel = computed(() => {
  if (activeView.value === 'framework') return structureJob.value
  if (activeView.value === 'visual') return renderJob.value
  if (activeView.value === 'orbit') return modelJob.value
  return null
})
const modelUrl = computed(() => modelJob.value?.modelUrl)
const structureModelUrl = computed(() => structureJob.value?.modelUrl)
const downloadingId = ref('')
const downloadError = ref('')

watch([modelUrl, structureModelUrl], () => { downloadError.value = '' })

async function downloadModel(job: DesignModelJob) {
  if (downloadingId.value) return
  downloadingId.value = job.id
  downloadError.value = ''
  try {
    await downloadDesignGlb(job.id)
  } catch {
    downloadError.value = job.modelType === 'structure' ? '框架下载失败，请重试。' : '模型下载失败，请重试。'
  } finally {
    downloadingId.value = ''
  }
}

const structureModelBusy = ref(false)
const structureModelError = ref('')
const structureRetry = ref(0)
const draftReady = ref(false)
const renderCamera = ref<DesignRenderView>('right')

function showRenderError(error: unknown) {
  renderBusy.value = false
  renderStatus.value = ''
  renderError.value = productSystemError(error) ?? (error instanceof Error ? error.message : '渲染失败，请确认本机展台设计工作台已启动。')
}

const renderWatcher = useAsyncJob({
  ...modelJobEvents,
  onData(job) {
    modelJob.value = job
    renderError.value = ''
    if (modelJobEvents.isPending(job)) return
    if (job.status === 'failed' || !job.modelUrl || !job.previews) {
      showRenderError(new Error(job.errorMessage || '三维模型生成失败，请检查服务配置后重试。'))
      return
    }
    renderJob.value = job
    if (renderBusy.value) renderCamera.value = 'right'
    renderStatus.value = renderBusy.value ? '三维模型和三个视角效果图已生成并保存。' : ''
    renderBusy.value = false
  },
  onError(error, initial) {
    if (initial) showRenderError(error)
    else renderError.value = '三维模型状态同步中断，正在重试。'
  },
})

let renderRequest = 0
const fixtureModels = ref<DesignFixture[]>([])
const fixtureModelsState = ref<'loading' | 'ready' | 'unavailable'>('loading')


async function restoreRenderPreview() {
  const owner = auth.currentUser?.id
  if (!owner || renderBusy.value) return
  renderWatcher.stop()
  const request = ++renderRequest
  const designId = session.id
  try {
    const sourceHash = await designSourceHash(designSource.value)
    const savedModel = await getLatestDesignModelJob(designId, sourceHash)
    if (request !== renderRequest) return
    if (savedModel) {
      modelJob.value = savedModel
      renderJob.value = savedModel
      if (savedModel.status === 'pending' || savedModel.status === 'queued' || savedModel.status === 'running') {
        renderStatus.value = '当前版本的三维模型和效果图仍在生成中。'
        renderWatcher.startWithData(savedModel.id, savedModel)
      } else if (savedModel.status === 'succeeded') {
        renderStatus.value = ''
      }
    }
  } catch { /* no saved model for this source */ }
}

async function generateRender() {
  if (renderBusy.value) return
  const invalidWalls = outOfBoundsArchWalls(entities.value, Math.round(layoutConfig.width * 1000), Math.round(layoutConfig.depth * 1000))
  if (invalidWalls.length) {
    switchView('visual')
    renderStatus.value = ''
    renderError.value = `${invalidWalls.map(wall => wall.name).join('、')}上的顶部造型超出展位边界，请在”布局设置”中调整。`
    return
  }
  const overLimit = overHeightFixtures(entities.value, fixtureModels.value, layoutConfig.height)
  if (overLimit.length) {
    renderError.value = overLimit.map(item => item.name).join('、') + ' 超出展台限高，请更换型号或提高场馆限高后重试。'
    return
  }
  renderBusy.value = true
  renderError.value = ''
  renderStatus.value = '正在准备当前方案…'
  modelJob.value = null
  renderWatcher.stop()
  const request = ++renderRequest
  try {
    if (artConfig.source === 'ai' && session.backgroundJobId && canvasPhase.value !== 'done') {
      throw new Error('请等待 AI 画面生成完成，或切换为官方模板。')
    }
    const artworkImages: Record<string, string> = {}
    if (artworkFaces.value.length) {
      if (activeView.value !== 'art') await switchView('art')
      await nextTick()
      for (const face of artworkFaces.value) {
        artworkFaceId.value = face.id
        await prepareArtwork()
        if (request !== renderRequest) return
        const image = artCanvasRef.value?.toDataURL('image/jpeg', 0.88)
        if (!image || image === 'data:,') throw new Error('画面尚未加载完成，请重试。')
        artworkImages[`${face.id}:front`] = image
        artworkImages[`${face.id}:back`] = image
      }
    }
    const payload = buildDesignRenderPayload({
      width: layoutConfig.width,
      depth: layoutConfig.depth,
      height: layoutConfig.height,
      entities: entities.value,
      brief: { theme: artConfig.title, decor: [artConfig.subtitle, artConfig.brand].filter(Boolean).join(' · ') },
      artworkImages,
    })
    await switchView('visual')
    renderStatus.value = '正在提交三维模型生成…'
    await sync()
    const designId = session.id
    const sourceHash = await designSourceHash(designSource.value)
    if (request !== renderRequest) return
    const jobId = await submitDesignModelJob(designId, payload, sourceHash, 'full', revision.value!)
    if (request !== renderRequest) return
    renderStatus.value = '正在生成三维模型和效果图…'
    renderWatcher.subscribe(jobId)
  } catch (error) {
    if (request === renderRequest) {
      await switchView('visual')
      if (request === renderRequest) showRenderError(error)
    }
  }
}

async function loadCanvasTemplates() {
  try {
    const templates = await fetchCanvasTemplates()
    if (!templates.length) return
    const loaded: Record<string, StyleValue> = {}
    for (const t of templates) {
      loaded[t.key] = { name: t.name, desc: t.description, paper: t.paper, ink: t.ink, accent: t.accent, marks: t.marks }
    }
    artworkStyles.value = loaded
    // 若当前 style 不在新列表中，切换到第一款
    if (!(artConfig.style in loaded)) {
      artConfig.style = Object.keys(loaded)[0] ?? 'coast'
    }
  } catch {
    // 静默降级，保留内置默认值
  }
}

function applyBackgroundJob(job: DesignBackgroundJob) {
  if (!backgroundJobEvents.isPending(job)) void fetchBalance()
  canvasActiveJob.value = job
  canvasError.value = ''
  if (job.status === 'failed') {
    canvasPhase.value = 'failed'
    canvasError.value = '画面生成失败，请修改提示词后重试。'
  } else {
    canvasPhase.value = backgroundJobEvents.isPending(job) ? 'generating' : 'done'
  }
}

const canvasWatcher = useAsyncJob({
  ...backgroundJobEvents,
  shouldRefresh: event => shouldRefreshGeneration(canvasActiveJob.value, event),
  onData: applyBackgroundJob,
  onError(_error, initial) {
    if (!initial) {
      canvasError.value = '画面状态同步中断，正在重试。'
      return
    }
    canvasPhase.value = 'failed'
    canvasError.value = '画面状态加载失败，请刷新后重试。'
  },
})

async function generateDesignBackground() {
  const prompt = canvasPrompt.value.trim()
  if (!prompt || canvasSubmitting.value || canvasPhase.value === 'generating') return
  canvasError.value = ''
  const job = await submitCanvas(prompt)
  if (!job || disposed) return
  canvasPrompt.value = prompt
  session.backgroundJobId = job.jobId
  applyBackgroundJob(job)
  canvasWatcher.startWithData(job.jobId, job)
  void sync().catch(() => {})
}

function restartBackground() {
  const prompt = canvasPrompt.value
  resetCanvas()
  canvasPrompt.value = prompt
}
const activeView = computed<ViewTab>(() => {
  const requestedView = route.query.view
  return typeof requestedView === 'string' && VIEW_TABS.some(tab => tab.id === requestedView)
    ? requestedView as ViewTab
    : 'visual'
})
const designSource = computed(() => ({
  layout: { ...layoutConfig },
  entities: entities.value,
  artwork: { ...artConfig },
  faces: faceArtwork,
  backgroundJobId: artConfig.source === 'ai' ? session.backgroundJobId : null,
}))
watch(designSource, () => {
  renderWatcher.stop()
  ++renderRequest
  renderBusy.value = false
  renderStatus.value = ''
  modelJob.value = null
  renderJob.value = null
}, { deep: true })

const faceSpec = computed(() => {
  const face = artworkFaces.value.find(entity => entity.id === artworkFaceId.value)
  if (!face) return '—'
  return `${Math.abs(face.angle ?? 0) % 180 === 90 ? face.depth : face.width} × ${face.height ?? defaultWallHeight(Math.round(layoutConfig.height * 1000))} mm`
})
const bomInput = computed(layout)
const structureEntities = computed(() => entities.value.filter(entity =>
  !entity.unconfirmed && entity.kind !== 'fixture',
))
const structurePayload = computed(() => buildDesignRenderPayload({
  ...layoutConfig,
  entities: structureEntities.value,
  brief: { theme: '', decor: '' },
  modelType: 'structure',
}))
const structureLayoutKey = computed(() => JSON.stringify(structurePayload.value))
const structureHint = computed(() => {
  if (!auth.currentUser?.id) return '登录后即可查看实体框架。'
  if (!structureEntities.value.length) return '添加已确认的墙体、门或立柱后即可查看框架图。'
  const invalidWalls = outOfBoundsArchWalls(structureEntities.value, Math.round(layoutConfig.width * 1000), Math.round(layoutConfig.depth * 1000))
  return invalidWalls.length ? `${invalidWalls.map(wall => wall.name).join('、')}上的顶部造型超出展位边界，请先调整布局。` : ''
})
function showStructureError(error: unknown) {
  const response = error as { data?: { error?: { reason?: string } } }
  structureModelError.value = productSystemError(error) ?? (response?.data?.error?.reason === 'FS62_RENDERER_UNAVAILABLE'
    ? '实体框架渲染服务暂不可用。'
    : response?.data ? '无法生成实体框架，请检查布局后重试。' : error instanceof Error ? error.message : '无法加载实体框架。')
  structureModelBusy.value = false
}

const structureWatcher = useAsyncJob({
  ...modelJobEvents,
  onData(job) {
    if (modelJobEvents.isPending(job)) return
    if (job.status === 'failed') return showStructureError(new Error(job.errorMessage || '实体框架生成失败。'))
    if (!job.modelUrl) return showStructureError(new Error('未找到生成的框架模型。'))
    structureJob.value = job
    structureModelBusy.value = false
    structureModelError.value = ''
  },
  onError(error, initial) {
    if (initial) showStructureError(error)
  },
})

watch([activeView, draftReady, () => auth.currentUser?.id, structureLayoutKey, structureHint, structureRetry],
  ([view, ready, owner, , hint], _, onCleanup) => {
    structureJob.value = null
    structureModelError.value = ''
    structureModelBusy.value = false
    if (view !== 'framework' || !ready || !owner || hint) return

    const payload = structurePayload.value
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    onCleanup(() => {
      cancelled = true
      clearTimeout(timer)
      structureWatcher.stop()
    })
    structureModelBusy.value = true

    async function generateStructureModel() {
      try {
        const designId = session.id
        const sourceHash = await designSourceHash(payload)
        if (cancelled) return
        await sync()
        if (cancelled) return
        const jobId = await submitDesignModelJob(designId, payload, sourceHash, 'structure', revision.value!)
        if (!cancelled) structureWatcher.subscribe(jobId)
      } catch (error) {
        if (!cancelled) showStructureError(error)
      }
    }

    timer = setTimeout(() => void generateStructureModel(), 250)
  },
)
const { result, previousPreview, previewError, productionIssue, exportError, downloading, retry, download } = useDesignBom(() => activeView.value === 'bom', () => fixtureModels.value)
const currentStyle = computed(() => artworkStyles.value[artConfig.style] ?? artworkStyles.value['coast'] ?? Object.values(artworkStyles.value)[0] ?? DEFAULT_STYLES['coast']!)
const planCanvasRef = ref<HTMLCanvasElement | null>(null)
const artCanvasRef = ref<HTMLCanvasElement | null>(null)
let resizeObs: ResizeObserver | null = null

function fitCanvas(canvas: HTMLCanvasElement | null): boolean {
  if (!canvas?.parentElement) return false
  const dpr = window.devicePixelRatio || 1
  const rect = canvas.parentElement.getBoundingClientRect()
  if (!rect.width || !rect.height) return false
  const W = Math.round(rect.width * dpr), H = Math.round(rect.height * dpr)
  if (canvas.width === W && canvas.height === H) return false
  canvas.width = W; canvas.height = H
  canvas.style.width = rect.width + 'px'; canvas.style.height = rect.height + 'px'
  return true
}
function renderPlan() {
  const cv = planCanvasRef.value; if (!cv) return
  fitCanvas(cv); const ctx = cv.getContext('2d'); if (!ctx) return
  drawFloorPlan(ctx, cv.width, cv.height)
}
function renderArt() {
  const cv = artCanvasRef.value; if (!cv) return
  fitCanvas(cv); const ctx = cv.getContext('2d'); if (!ctx) return
  drawArtwork(ctx, cv.width, cv.height)
}
async function switchView(view: ViewTab) {
  if (view === 'art' && overHeightFixtures(entities.value, fixtureModels.value, layoutConfig.height).length) return
  if (view === 'plan') {
    openLayout()
    return
  }
  await router.replace({ query: editorQuery(route.query, view) })
  if (view === 'visual' || view === 'orbit') void restoreRenderPreview()
  if (view === 'art') nextTick(() => {
    if (artCanvasRef.value?.parentElement) resizeObs?.observe(artCanvasRef.value.parentElement)
    renderArt()
  })
}
function openLayout() {
  void router.push({ query: editorQuery(route.query, 'layout') })
}
watch([() => JSON.stringify(layoutConfig), () => JSON.stringify(artConfig), () => JSON.stringify(faceArtwork), artworkFaceId], () => {
  if (activeView.value === 'art') nextTick(renderArt)
})

function drawFloorPlan(ctx: CanvasRenderingContext2D, W: number, H: number) {
  const dpr = window.devicePixelRatio || 1
  const widthMm = layoutConfig.width * 1000, depthMm = layoutConfig.depth * 1000
  const padX = 54 * dpr, padY = 40 * dpr
  const scale = Math.min((W - padX * 2) / widthMm, (H - padY * 2) / depthMm)
  const ox = (W - widthMm * scale) / 2, oy = (H - depthMm * scale) / 2
  const px = (x: number) => ox + x * scale
  const py = (y: number) => oy + y * scale
  const pd = (mm: number) => mm * scale

  ctx.fillStyle = '#F5F6F7'; ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = '#E6E1D9'; ctx.fillRect(px(0), py(0), pd(widthMm), pd(depthMm))
  ctx.strokeStyle = 'rgba(0,0,0,0.075)'; ctx.lineWidth = 0.5 * dpr
  for (let x = 0; x <= widthMm; x += 500) { ctx.beginPath(); ctx.moveTo(px(x), py(0)); ctx.lineTo(px(x), py(depthMm)); ctx.stroke() }
  for (let y = 0; y <= depthMm; y += 500) { ctx.beginPath(); ctx.moveTo(px(0), py(y)); ctx.lineTo(px(widthMm), py(y)); ctx.stroke() }

  const { wings } = layoutConfig
  const rearW = bomInput.value.walls[0]?.length ?? 0, rearX = (widthMm - rearW) / 2, WT = FRAME_THICKNESS_MM
  ctx.fillStyle = '#344D5E'
  ctx.fillRect(px(rearX), py(0), pd(rearW), pd(WT))
  if (wings === 'both' || wings === 'left') ctx.fillRect(px(rearX), py(0), pd(WT), pd(FRAME_WIDTH_MM))
  if (wings === 'both' || wings === 'right') ctx.fillRect(px(rearX + rearW - WT), py(0), pd(WT), pd(FRAME_WIDTH_MM))

  const deskCount = Math.ceil(layoutConfig.stations / 3), deskW = 1556, deskD = 560, deskY = depthMm * 0.52
  for (let i = 0; i < deskCount; i++) {
    const deskX = deskCount === 1 ? widthMm / 2 - deskW / 2
      : widthMm / 2 - widthMm * 0.325 + i * (widthMm * 0.65 / (deskCount - 1)) - deskW / 2
    ctx.fillStyle = '#C5D4E0'; ctx.strokeStyle = '#8AA0B0'; ctx.lineWidth = 1 * dpr
    ctx.fillRect(px(deskX), py(deskY), pd(deskW), pd(deskD))
    ctx.strokeRect(px(deskX), py(deskY), pd(deskW), pd(deskD))
    const fs = Math.max(10, Math.round(pd(260)))
    ctx.fillStyle = '#5a7080'; ctx.font = `${fs}px system-ui,sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillText(deskCount === 1 ? '耳机展示柜' : (i === 0 ? '左侧耳机展示柜' : '右侧耳机展示柜'), px(deskX + deskW / 2), py(deskY + deskD / 2))
  }
  ctx.fillStyle = '#D0CDCA'; ctx.strokeStyle = '#A5A0A0'; ctx.lineWidth = 1 * dpr
  ctx.fillRect(px(widthMm / 2 - 600), py(WT + 50), pd(1200), pd(480))
  ctx.strokeRect(px(widthMm / 2 - 600), py(WT + 50), pd(1200), pd(480))

  ctx.strokeStyle = '#FF8C42'; ctx.lineWidth = 1.5 * dpr
  ctx.setLineDash([5 * dpr, 4 * dpr])
  ctx.beginPath(); ctx.moveTo(px(0), py(depthMm)); ctx.lineTo(px(widthMm), py(depthMm)); ctx.stroke()
  ctx.setLineDash([])

  const hr = 4.5 * dpr; ctx.fillStyle = '#FF8C42'
  const handles: [number, number][] = [[rearX, 0], [rearX + rearW, 0]]
  if (wings !== 'none') handles.push([rearX, FRAME_WIDTH_MM], [rearX + rearW, FRAME_WIDTH_MM])
  for (const [hx, hy] of handles) { ctx.beginPath(); ctx.arc(px(hx), py(hy), hr, 0, Math.PI * 2); ctx.fill() }

  const lfs = Math.max(10, Math.round(13 * dpr))
  ctx.fillStyle = '#333'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  ctx.font = `${lfs}px system-ui,sans-serif`
  ctx.fillText('正面宽', px(widthMm / 2), py(0) - 36 * dpr)
  ctx.font = `bold ${lfs}px system-ui,sans-serif`
  ctx.fillText(`${widthMm} mm`, px(widthMm / 2), py(0) - 20 * dpr)
  ctx.save(); ctx.translate(px(0) - 32 * dpr, py(depthMm / 2)); ctx.rotate(-Math.PI / 2)
  ctx.font = `${lfs}px system-ui,sans-serif`; ctx.fillStyle = '#555'
  ctx.fillText(`进深  ${depthMm} mm`, 0, 0); ctx.restore()
  ctx.fillStyle = '#FF8C42'; ctx.font = `${lfs}px system-ui,sans-serif`; ctx.textBaseline = 'top'
  ctx.fillText('↑ 主入口', px(widthMm / 2), py(depthMm) + 6 * dpr)
  ctx.fillStyle = '#888'; ctx.font = `${Math.max(9, Math.round(11 * dpr))}px system-ui,sans-serif`
  ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'
  ctx.fillText(`500 mm / 格 · 墙体模数 ${FRAME_THICKNESS_MM} mm`, px(0), H - 2 * dpr)
}

const aiImage = computed(() => {
  if (artConfig.source !== 'ai' || activeFaceArtwork.value.image) return
  const wall = artworkFaces.value.find(item => item.id === artworkFaceId.value)
  if (!wall) return
  const direction = activeFaceArtwork.value.direction || artworkDirection(wall, layoutConfig.width * 1000, layoutConfig.depth * 1000)
  return canvasActiveJob.value?.directions.find(item => item.direction === direction)?.previewUrl
})
watch(aiImage, () => nextTick(renderArt))

function drawArtwork(ctx: CanvasRenderingContext2D, W: number, H: number) {
  const override = activeFaceArtwork.value
  const style = artworkStyles.value[override.style ?? artConfig.style] ?? currentStyle.value
  paintArtwork(ctx, W, H, window.devicePixelRatio || 1, artConfig, override, style, aiImage.value, getArtworkImage)
}

const artworkImageCache = new Map<string, HTMLImageElement>()
function getArtworkImage(src: string) {
  let image = artworkImageCache.get(src)
  if (!image) {
    image = new Image()
    artworkImageCache.set(src, image)
    image.onload = () => { if (activeView.value === 'art') renderArt() }
    image.crossOrigin = 'anonymous'
    image.onerror = () => { artworkError.value = '画面加载失败，请重新打开方案。' }
    image.src = src
  }
  return image
}

async function readArtworkImage(file?: File): Promise<string> {
  if (!file) return ''
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 25 * 1024 * 1024) {
    throw new Error('请选择 25 MB 以内的 PNG、JPG 或 WebP 图片。')
  }
  const source = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = source
    await image.decode()
    const scale = Math.min(1, 1440 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/webp', 0.88)
  } finally {
    URL.revokeObjectURL(source)
  }
}

async function updateArtworkAsset(files: File[], key: 'logo' | 'product' | 'face') {
  const file = files[0]
  if (!file || artworkUploadBusy[key]) return
  artworkUploadBusy[key] = true
  artworkError.value = ''
  try {
    const image = await readArtworkImage(file)
    if (key === 'face') faceArtwork[artworkFaceId.value] = { ...activeFaceArtwork.value, image }
    else artConfig[key] = image
    await nextTick(renderArt)
  } catch (error) {
    artworkError.value = error instanceof Error ? error.message : '图片读取失败，请重试。'
  } finally {
    artworkUploadBusy[key] = false
  }
}

function clearFaceArtwork() {
  delete faceArtwork[artworkFaceId.value]
  nextTick(renderArt)
}

function setFaceStyle(val: string) {
  const style = val === '__default__' ? '' : val
  faceArtwork[artworkFaceId.value] = { ...activeFaceArtwork.value, style: style || undefined }
  nextTick(renderArt)
}

async function prepareArtwork() {
  renderArt()
  await Promise.all([artConfig.logo, artConfig.product, activeFaceArtwork.value.image, aiImage.value]
    .map(src => src && artworkImageCache.get(src)?.decode()))
  renderArt()
}

async function downloadArtworkFace() {
  try { await prepareArtwork() }
  catch { artworkError.value = '画面加载失败，请重新打开方案。'; return }
  const canvas = artCanvasRef.value
  if (!canvas) return
  const anchor = document.createElement('a')
  anchor.href = canvas.toDataURL('image/png')
  anchor.download = `${artworkFaces.value.find(face => face.id === artworkFaceId.value)?.name ?? '画面'}-预览稿.png`
  anchor.click()
}

onMounted(() => {
  listDesignFixtures().then(models => {
    fixtureModels.value = models
    fixtureModelsState.value = 'ready'
  }).catch(() => {
    fixtureModelsState.value = 'unavailable'
  })
  void loadCanvasTemplates()
  let renderOnOpen = route.query.generate === '1'
  nextTick(async () => {
    const selected = route.query.backgroundJobId
    const jobId = typeof selected === 'string' ? selected : session.backgroundJobId
    if (jobId) {
      try {
        const job = await getDesignBackgroundJob(jobId)
        if (disposed) return
        if (selected) {
          if (job.jobId !== selected || !job.directions.some(item => item.previewUrl)) throw new Error('No usable artwork')
          artConfig.source = 'ai'
          session.backgroundJobId = job.jobId
          await router.replace({ query: editorQuery(route.query, 'art') })
        }
        applyBackgroundJob(job)
        canvasWatcher.startWithData(job.jobId, job)
        if (selected) void sync().catch(() => {})
      } catch { canvasError.value = '无法载入画面，请刷新后重试。' }
    }
    if (disposed) return
    draftReady.value = true
    if (!renderOnOpen) void restoreRenderPreview()
    if (activeView.value === 'art') renderArt()
    else { fitCanvas(planCanvasRef.value); renderPlan() }
    if (renderOnOpen) {
      renderOnOpen = false
      await router.replace({ query: editorQuery(route.query, activeView.value) })
      if (disposed) return
      void nextTick(generateRender)
    }
  })
  resizeObs = new ResizeObserver(() => {
    if (activeView.value === 'plan') { fitCanvas(planCanvasRef.value); renderPlan() }
    else if (activeView.value === 'art') { fitCanvas(artCanvasRef.value); renderArt() }
  })
  if (planCanvasRef.value?.parentElement) resizeObs.observe(planCanvasRef.value.parentElement)
  if (artCanvasRef.value?.parentElement) resizeObs.observe(artCanvasRef.value.parentElement)
})
onUnmounted(() => {
  disposed = true
  resizeObs?.disconnect()
  renderRequest++
})
</script>

<template>
  <MainLayout>
    <main id="main-content" class="wb-page editor-page">

      <DesignEditorHeader :active="activeView" :issue="productionIssue" @select="switchView">
        <Button v-if="modelJob && modelUrl" type="button" variant="outline" size="sm" :disabled="!!downloadingId" @click="downloadModel(modelJob)">
          <Download class="size-4" aria-hidden="true" />
          {{ downloadingId === modelJob.id ? '下载中…' : '下载展台模型（GLB）' }}
        </Button>
        <Button v-if="structureJob && structureModelUrl" type="button" variant="outline" size="sm" :disabled="!!downloadingId" @click="downloadModel(structureJob)">
          <Download class="size-4" aria-hidden="true" />
          {{ downloadingId === structureJob.id ? '下载中…' : '下载框架模型（GLB）' }}
        </Button>
      </DesignEditorHeader>
      <p v-if="downloadError" class="mb-3 text-right text-sm text-destructive" role="alert">{{ downloadError }}</p>
      <div
        v-if="displayedModel?.status === 'succeeded' && displayedModel.resourcesChanged !== false"
        class="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted px-3 py-2 text-sm"
        role="status"
      >
        <span>
          {{ displayedModel.resourceVersion ? '渲染资源已更新。当前预览沿用原资源。' : '此历史预览未记录渲染资源版本。' }}
          重新生成可使用最新资源，已交付的文件保持不变。
        </span>
        <Button
          type="button" variant="outline" size="sm" :disabled="renderBusy || structureModelBusy"
          @click="activeView === 'framework' ? structureRetry++ : generateRender()"
        >
          使用最新资源重新生成
        </Button>
      </div>

      <!-- Main workspace -->
      <div class="wb-workspace editor-workspace" :class="{ 'is-single': activeView !== 'art' }">

        <!-- ── Left: Preview panel ── -->
        <DesignBomPanel
          v-if="activeView === 'bom'" :width="layoutConfig.width" :depth="layoutConfig.depth"
          :result="result" :previous-preview="previousPreview" :error="previewError" :export-error="exportError"
          :downloading="downloading" @retry="retry" @download="download"
        />
        <DesignPreviewPanel v-else>
          <template v-if="activeView === 'art'" #tools>
            <Button type="button" variant="outline" size="sm" @click="downloadArtworkFace">
              <Download class="size-4" aria-hidden="true" /> 下载本面预览稿
            </Button>
          </template>
          <div v-if="activeView === 'visual'" class="wb-render-view">
            <DesignRenderGallery
              v-if="renderJob && Object.keys(renderImages).length" :key="renderJob.id"
              v-model="renderCamera" :job-id="renderJob.id" :images="renderImages"
              @update:images="renderJob.previews = $event"
            />
            <DesignWorkbenchEmptyView v-else view="visual" />
            <p v-if="renderStatus" class="wb-render-status" role="status">{{ renderStatus }}</p>
            <p v-if="renderError" class="wb-render-error" role="alert">{{ renderError }}</p>
          </div>
          <div v-if="activeView === 'orbit'" class="wb-orbit-stage">
            <DesignModelViewer v-if="modelUrl" :src="modelUrl" />
            <DesignWorkbenchEmptyView v-else view="orbit" />
            <p v-if="renderBusy || (modelJob && modelJobEvents.isPending(modelJob))" class="wb-render-status" role="status">三维模型生成中…</p>
          </div>

          <!-- 平面布局 -->
          <DesignWorkbenchPlanView v-if="activeView === 'plan'">
            <canvas ref="planCanvasRef" class="wb-canvas" aria-label="展台平面布局图" />
          </DesignWorkbenchPlanView>

          <!-- 展台画面 -->
          <DesignWorkbenchArtView v-if="activeView === 'art'">
            <canvas ref="artCanvasRef" class="wb-canvas" aria-label="展台画面预览" />
          </DesignWorkbenchArtView>

          <!-- 框架图 -->
          <DesignWorkbenchFrameworkView v-if="activeView === 'framework'" :ready="Boolean(structureModelUrl)">
            <DesignModelViewer v-if="structureModelUrl" :src="structureModelUrl" />
            <div v-else class="wb-framework-status">
              <p v-if="structureModelError" role="alert">{{ structureModelError }}</p>
              <p v-else role="status">{{ structureHint || (structureModelBusy ? '正在使用实体零件组装框架模型…' : '正在准备结构模型…') }}</p>
              <Button v-if="structureModelError" variant="outline" size="sm" @click="structureRetry++">重试</Button>
            </div>
          </DesignWorkbenchFrameworkView>

          <template #summary>
            <span>
              {{ layoutConfig.width * 1000 }} × {{ layoutConfig.depth * 1000 }} mm ·
              {{ result ? '总高 ' + result.heightMm : '限高 ' + bomInput.height }} mm · {{ bomInput.walls.length }} 道墙 ·
              {{ bomInput.fixtures.length }} 件展具
            </span>
            <span v-if="activeView === 'art'">
              {{ artworkFaces.find(face => face.id === artworkFaceId)?.name ?? '连续品牌背墙' }} · 内侧 · {{ faceSpec }}
            </span>
          </template>
        </DesignPreviewPanel>

        <DesignLayoutControls
          v-if="activeView === 'art'"
          :width="layoutConfig.width" :depth="layoutConfig.depth" :height="layoutConfig.height" :wings="layoutConfig.wings"
          :stations="layoutConfig.stations" :entities="entities" :selected="null" :checks="[]" :summary="''"
          :brief="{ theme: artConfig.title, decor: artConfig.subtitle }"
          active-tab="art" :height-mm="result?.heightMm" :rendering="renderBusy" :has-render="Object.keys(renderImages).length > 0"
          :fixture-models="fixtureModels" :fixture-models-state="fixtureModelsState"
          @render-artwork="switchView('art'); nextTick(renderArt)"
          @generate-render="generateRender"
        >
          <template #art>
            <div class="wb-art-settings">
              <ToggleGroup :model-value="artConfig.source" type="single" class="wb-art-source" @update:model-value="(value) => { if (value) artConfig.source = value as 'official' | 'ai' }">
                <ToggleGroupItem value="official" variant="outline" class="wb-art-source-option">官方模板</ToggleGroupItem>
                <ToggleGroupItem value="ai" variant="outline" class="wb-art-source-option">AI 生成背景图</ToggleGroupItem>
              </ToggleGroup>
              <template v-if="artConfig.source === 'official'">
                <div class="wb-style-grid">
                  <Button v-for="(style, key) in artworkStyles" :key="key" type="button" variant="outline" :class="['wb-style-card', artConfig.style === key && 'active']" @click="artConfig.style = key; nextTick(renderArt)">
                    <div class="wb-style-swatch" :style="{ background: style.paper }"><span :style="{ background: style.accent }" /><i :style="{ background: style.ink }" /></div>
                    <span><strong>{{ style.name }}</strong><small>{{ style.desc }}</small></span>
                  </Button>
                </div>
                <label class="wb-color-row">强调色 <Input type="color" :model-value="artConfig.accent || currentStyle.accent" @update:model-value="artConfig.accent = String($event); nextTick(renderArt)" /><Button variant="link" size="sm" @click="artConfig.accent = ''; nextTick(renderArt)">恢复风格原色</Button></label>
                <p class="wb-art-hint">调整重点色块、线条和光晕，选色后自动刷新展台画面。</p>
              </template>
              <template v-else>
                <label v-if="canvasActiveJob" class="wb-art-prompt">
                  <span>当前墙面底图</span>
                  <Select :model-value="activeFaceArtwork.direction || 'auto'" @update:model-value="value => faceArtwork[artworkFaceId] = { ...activeFaceArtwork, direction: value === 'auto' ? undefined : String(value) }">
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">按墙面方向自动匹配</SelectItem>
                      <SelectItem v-for="item in canvasActiveJob.directions" :key="item.direction" :value="item.direction" :disabled="!item.previewUrl">{{ { front: '前面', back: '后面', left: '左面', right: '右面' }[item.direction] }}</SelectItem>
                    </SelectContent>
                  </Select>
                  <span v-if="!aiImage && !activeFaceArtwork.image">当前方向没有底图，使用模板预览。</span>
                </label>
                <label class="wb-art-prompt"><span>背景风格描述</span><Textarea v-model="canvasPrompt" rows="3" maxlength="360" :disabled="canvasSubmitting || !!canvasConfirmation || canvasPhase === 'generating'" placeholder="例如：医药展，蓝白配色，细胞显微纹理，干净且有留白" /></label>
                <p class="wb-art-hint">描述颜色、图案和氛围，生成前、后、左、右四个方向的背景底图。可在“品牌与商品”中添加品牌文字与标识。</p>
                <GenerationCost v-if="canvasConfirmation" background :unit="canvasConfirmation.offer.unitCredits" :total="canvasConfirmation.offer.maxCredits" />
                <Button v-if="pendingCanvas" variant="outline" :disabled="canvasSubmitting" @click="restartBackground">{{ t('designStudio.newGeneration') }}</Button>
                <Button v-else-if="canvasConfirmation" variant="outline" :disabled="canvasSubmitting" @click="cancelQuote">{{ t('schemeTheme.dialogBack') }}</Button>
                <Button :disabled="!canvasPrompt.trim() || canvasSubmitting || canvasPhase === 'generating'" @click="generateDesignBackground">{{ canvasPhase === 'generating' ? '正在生成四向背景图…' : canvasLabel }}</Button>
                <p v-if="canvasNotice || canvasError" class="wb-art-error" role="alert">{{ canvasNotice || canvasError }}</p>
                <p v-else-if="canvasConfirmation" class="wb-art-hint">{{ t('schemeTheme.confirmDialogDesc') }}</p>
                <p v-else-if="canvasPhase === 'generating'" class="wb-art-hint" role="status">正在生成各方向的背景图，请稍候。</p>
                <p v-else-if="canvasPhase === 'done'" class="wb-art-success" role="status">背景图生成完成，可逐面查看已生成的底图。</p>
              </template>
            </div>
          </template>
          <template #brand>
            <div class="wb-art-settings">
              <p class="wb-art-hint">更新展台画面后，品牌、标题和商品素材会自动排版到画面上。</p>
              <label class="wb-art-prompt"><span>品牌名称</span><Input v-model="artConfig.brand" placeholder="输入品牌名" @update:model-value="nextTick(renderArt)" /></label>
              <label class="wb-art-prompt"><span>主标题</span><Input v-model="artConfig.title" placeholder="例如：品牌口号或新品名称" @update:model-value="nextTick(renderArt)" /></label>
              <label class="wb-art-prompt"><span>副标题</span><Input v-model="artConfig.subtitle" placeholder="例如：新品发布 / 系列介绍" @update:model-value="nextTick(renderArt)" /></label>
              <div class="wb-art-upload-row">
                <FileUpload accept="image/png,image/jpeg,image/webp" :max-files="1" :disabled="artworkUploadBusy.logo" :label="artworkUploadBusy.logo ? '正在处理 Logo…' : artConfig.logo ? 'Logo 已添加 · 点击更换' : '上传 Logo'" hint="PNG、JPG 或 WebP，最大 25 MB" @select="updateArtworkAsset($event, 'logo')" />
                <Button v-if="artConfig.logo" type="button" variant="link" size="sm" @click="artConfig.logo = ''; nextTick(renderArt)">移除</Button>
              </div>
              <div class="wb-art-upload-row">
                <FileUpload accept="image/png,image/jpeg,image/webp" :max-files="1" :disabled="artworkUploadBusy.product" :label="artworkUploadBusy.product ? '正在处理商品图…' : artConfig.product ? '商品图已添加 · 点击更换' : '上传商品图'" hint="PNG、JPG 或 WebP，最大 25 MB" @select="updateArtworkAsset($event, 'product')" />
                <Button v-if="artConfig.product" type="button" variant="link" size="sm" @click="artConfig.product = ''; nextTick(renderArt)">移除</Button>
              </div>
            </div>
          </template>
          <template #face>
            <div class="wb-art-settings">
              <label class="wb-art-prompt"><span>选择展台表面</span>
                <Select :model-value="artworkFaceId" :disabled="!artworkFaces.length" @update:model-value="artworkFaceId = String($event)">
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem v-for="face in artworkFaces" :key="face.id" :value="face.id">{{ face.name }}</SelectItem>
                  </SelectContent>
                </Select>
              </label>
              <p v-if="artworkFaces.length" class="wb-art-hint">{{ faceSpec }} · 默认跟随整套画面设置；修改此面不会影响其他墙面。</p>
              <label v-if="artworkFaces.length" class="wb-art-prompt"><span>此面风格</span>
                <Select :model-value="activeFaceArtwork.style ?? '__default__'" @update:model-value="setFaceStyle(String($event))">
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__default__">跟随当前方案</SelectItem>
                    <SelectItem v-for="(style, key) in artworkStyles" :key="key" :value="String(key)">{{ style.name }}</SelectItem>
                  </SelectContent>
                </Select>
              </label>
              <label v-if="artworkFaces.length" class="wb-art-prompt"><span>此面标题</span>
                <Input :model-value="activeFaceArtwork.title ?? ''" placeholder="使用方案默认标题" @update:model-value="faceArtwork[artworkFaceId] = { ...activeFaceArtwork, title: String($event) || undefined }; nextTick(renderArt)" />
              </label>
              <div v-if="artworkFaces.length" class="wb-art-upload-row">
                <FileUpload accept="image/png,image/jpeg,image/webp" :max-files="1" :disabled="artworkUploadBusy.face" :label="artworkUploadBusy.face ? '正在处理画面…' : activeFaceArtwork.image ? '替换此面整张画面' : '上传此面整张画面'" hint="PNG、JPG 或 WebP，最大 25 MB" @select="updateArtworkAsset($event, 'face')" />
                <Button v-if="activeFaceArtwork.image || activeFaceArtwork.title || activeFaceArtwork.style" type="button" variant="link" size="sm" @click="clearFaceArtwork">恢复默认排版</Button>
              </div>
            </div>
          </template>
          <template #artError>
            <p v-if="artworkError" class="wb-art-error px-4 py-2" role="alert">{{ artworkError }}</p>
          </template>
        </DesignLayoutControls>
      </div>
    </main>
  </MainLayout>
</template>

<style scoped src="./editor-workspace.css"></style>
<style scoped>

/* ── Preview panel ── */
.wb-render-view { display: grid; gap: .65rem; padding: .7rem; }
.wb-render-status,.wb-render-error { margin: 0; font-size: .875rem; }
.wb-render-status { color: hsl(var(--muted-foreground)); }
.wb-render-error { color: hsl(var(--destructive)); }
.wb-framework-status { display: flex; height: 100%; flex-direction: column; align-items: center; justify-content: center; gap: .75rem; padding: 2rem; color: hsl(var(--muted-foreground)); font-size: .875rem; text-align: center; }

.wb-canvas { display: block; width: 100%; height: 100%; }


.wb-art-settings { display: grid; gap: .75rem; }
.wb-art-source { display: grid; grid-template-columns: 1fr 1fr; gap: .35rem; }
.wb-art-source-option { min-height: 2.25rem; height: auto; border-color: hsl(var(--border)); border-radius: calc(var(--radius) - 2px); color: hsl(var(--muted-foreground)); font-size: .875rem; font-weight: 500; }
.wb-art-source-option[data-state="on"] { border-color: hsl(var(--warning)); background: hsl(var(--warning) / .1); color: hsl(var(--foreground)); }
.wb-style-grid { display: grid; grid-template-columns: 1fr 1fr; gap: .45rem; }
.wb-style-card { display: grid; justify-content: stretch; height: auto; gap: .35rem; padding: .4rem; border-radius: .5rem; text-align: left; white-space: normal; }
.wb-style-card > span { justify-self: stretch; text-align: left; }
.wb-style-card.active { border-color: hsl(var(--primary)); box-shadow: 0 0 0 1px hsl(var(--primary)); }
.wb-style-swatch { position: relative; height: 3rem; overflow: hidden; border: 1px solid hsl(var(--border)); border-radius: .3rem; }
.wb-style-swatch span { position: absolute; right: 0; bottom: 0; left: 0; height: 28%; opacity: .85; }
.wb-style-swatch i { position: absolute; top: 30%; left: 10%; width: 50%; height: 8%; opacity: .5; }
.wb-style-card > span { display: grid; gap: .1rem; }
.wb-style-card strong { font-size: .75rem; }
.wb-style-card small,.wb-art-hint { color: hsl(var(--muted-foreground)); font-size: .75rem; line-height: 1.5; }
.wb-color-row { display: flex; align-items: center; gap: .4rem; font-size: .75rem; }
.wb-color-row :deep(input[type="color"]) { width: 2.4rem; height: 2.4rem; padding: .2rem; }
.wb-art-prompt { display: grid; gap: .3rem; font-size: .75rem; }
.wb-art-prompt :deep(input) { height: 2.4rem; font-size: .75rem; }
.wb-art-prompt :deep(textarea) { min-height: 4.5rem; padding: .45rem .55rem; font-size: .75rem; resize: vertical; }
.wb-art-upload-row { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem; }
.wb-art-upload-row :deep(button[aria-label]) { padding: .75rem; }
.wb-face-select { width: 100%; min-height: 2.4rem; padding: .4rem .55rem; border: 1px solid hsl(var(--input)); border-radius: .4rem; background: hsl(var(--background)); color: hsl(var(--foreground)); font-size: .75rem; }

.wb-art-error { color: hsl(var(--destructive)); font-size: .875rem; }
.wb-art-success { color: hsl(var(--primary)); font-size: .75rem; }

@media (min-width: 801px) {
  .wb-render-view, .wb-orbit-stage { flex: 1; min-height: 0; overflow: auto; }
  .wb-render-view { grid-template-rows: minmax(96px, 1fr); grid-auto-rows: max-content; }
  .wb-orbit-stage { display: flex; flex-direction: column; }
  .wb-orbit-stage > :first-child { flex: 1; min-height: 0; }
  .wb-render-view :deep(.wb-view-empty) { min-height: 0; padding: 1rem; }
}
</style>
