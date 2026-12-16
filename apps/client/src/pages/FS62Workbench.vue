<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { LayoutPanelLeft, Save } from 'lucide-vue-next'
import MainLayout from '@/layouts/MainLayout.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FileUpload } from '@/components/ui/file-upload'
import Fs62BomPanel from '@/features/fs62-layout/Fs62BomPanel.vue'
import Fs62LayoutControls from '@/features/fs62-layout/Fs62LayoutControls.vue'
import Fs62WorkbenchEmptyView from '@/features/fs62-layout/Fs62WorkbenchEmptyView.vue'
import Fs62WorkbenchPlanView from '@/features/fs62-layout/Fs62WorkbenchPlanView.vue'
import Fs62WorkbenchArtView from '@/features/fs62-layout/Fs62WorkbenchArtView.vue'
import Fs62WorkbenchFrameworkView from '@/features/fs62-layout/Fs62WorkbenchFrameworkView.vue'
import Fs62ModelViewer from '@/features/fs62-layout/Fs62ModelViewer.vue'
import { FS62_LAYOUT_HANDOFF, TOTAL_HEIGHT_MM, templateEntities, toBomLayout, type TemplateLayout } from '@/features/fs62-layout/bom-layout'
import { outOfBoundsArchWalls } from '@/features/fs62-layout/arch-geometry'
import type { LayoutArch, LayoutBrief, LayoutEntity, LayoutEntityKind } from '@/features/fs62-layout/types'
import { useFs62Bom } from '@/features/fs62-layout/useFs62Bom'
import { useAuthStore } from '@/stores/auth'
import { listCanvasTemplatesApi } from '@/services/api/canvas-templates'
import { createCanvasArtworkOffer, getCanvasArtworkJob, submitCanvasArtworkJob, type CanvasArtworkJob } from '@/services/api/booth-design'
import { buildFs62RenderPayload, fs62SourceHash, getFs62ModelJob, getLatestFs62ModelJob, submitFs62ModelJob, type Fs62ModelJob, type Fs62RenderView } from '@/services/api/fs62-render'
import { fs62BomDesignId, listFs62FixtureModels, type Fs62FixtureModel } from '@/services/api/fs62-bom'

type ViewTab = 'orbit' | 'visual' | 'plan' | 'art' | 'framework' | 'bom'
type CtrlTab = 'plan' | 'art'
type StyleKey = string

type StyleValue = { name: string; desc: string; paper: string; ink: string; accent: string; marks: string }

// 降级默认值：API 加载失败时保留原4款
const DEFAULT_STYLES: Record<string, StyleValue> = {
  coast:    { name: '极简杂志', desc: '留白 · 细线',    paper: '#F3F0E7', ink: '#102D37', accent: '#72C6AF', marks: '#62938F' },
  launch:   { name: '大字撞色', desc: '粗体 · 几何色块', paper: '#F1F3FD', ink: '#172785', accent: '#FF684E', marks: '#718CFF' },
  collage:  { name: '复古拼贴', desc: '纸张 · 网点',    paper: '#EDE0C7', ink: '#3D262C', accent: '#C44E39', marks: '#806047' },
  gradient: { name: '霓虹渐变', desc: '光晕 · 层次',    paper: '#F0F1FF', ink: '#111732', accent: '#8470FD', marks: '#5F6FDF' },
}

const artworkStyles = ref<Record<string, StyleValue>>(DEFAULT_STYLES)
const VIEW_TABS: { id: ViewTab; label: string; description: string }[] = [
  { id: 'orbit', label: '360° 查看', description: '空间效果' },
  { id: 'visual', label: '效果图', description: '三视角预览' },
  { id: 'plan', label: '平面布局', description: '墙体与展具' },
  { id: 'art', label: '画面稿', description: '逐面编辑' },
  { id: 'framework', label: '框架图', description: '结构检查' },
  { id: 'bom', label: '方案清单', description: '物料导出' },
]

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()

const layoutConfig = reactive<TemplateLayout>({
  width: 6, depth: 3, height: 2.5,
  wings: 'both' as 'both' | 'left' | 'right' | 'none',
  outer: true,
  stations: 6, carpet: 'gray',
})
const artConfig = reactive({
  style: 'coast' as StyleKey, source: 'official' as 'official' | 'ai',
  accent: '', brand: '', title: '', subtitle: '', logo: '', product: '',
})
type FaceArtwork = { style?: StyleKey; title?: string; image?: string }
const faceArtwork = reactive<Record<string, FaceArtwork>>({})
const artworkFaceId = ref('rear-wall')
const activeFaceArtwork = computed(() => faceArtwork[artworkFaceId.value] ?? {})

// AI 自定义画面状态
const canvasPrompt = ref('')
const canvasSubmitting = ref(false)
const canvasError = ref('')
const artworkError = ref('')
const artworkUploadBusy = reactive({ logo: false, product: false, face: false })
const canvasActiveJob = ref<CanvasArtworkJob | null>(null)
const canvasPhase = ref<'idle' | 'generating' | 'done' | 'failed'>('idle')
let canvasPollTimer: ReturnType<typeof setInterval> | null = null
let canvasPolling = false
const renderBusy = ref(false)
const renderError = ref('')
const renderStatus = ref('')
const renderImages = ref<Partial<Record<Fs62RenderView, string>>>({})
const modelJob = ref<Fs62ModelJob | null>(null)
const modelUrl = ref('')
const structureModelUrl = ref('')
const structureModelBusy = ref(false)
const structureModelError = ref('')
const structureRetry = ref(0)
const draftReady = ref(false)
const renderCamera = ref<Fs62RenderView>('right')
let renderPollTimer: ReturnType<typeof setTimeout> | null = null
let renderRequest = 0
const restoringHandoff = ref(false)
const fixtureModels = ref<Fs62FixtureModel[]>([])
const fixtureModelsState = ref<'loading' | 'ready' | 'unavailable'>('loading')

const renderViews: { id: Fs62RenderView; label: string }[] = [
  { id: 'front', label: '正面平视' },
  { id: 'left', label: '左前 45° 低机位' },
  { id: 'right', label: '右侧鸟瞰' },
]

async function restoreRenderPreview() {
  const owner = auth.currentUser?.id
  if (!owner) return
  const designId = fs62BomDesignId(draftKey, owner)
  try {
    const sourceHash = await fs62SourceHash(fs62Source.value)
    const savedModel = await getLatestFs62ModelJob(designId, sourceHash)
    if (savedModel) {
      modelJob.value = savedModel
      modelUrl.value = savedModel.modelUrl ?? ''
      renderImages.value = savedModel.previews ?? {}
      if (savedModel.status === 'pending' || savedModel.status === 'queued' || savedModel.status === 'running') {
        renderStatus.value = '当前版本的三维模型和效果图仍在生成中。'
      } else if (savedModel.status === 'succeeded') {
        renderStatus.value = '已恢复当前版本的三维模型和效果图。'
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
  const boothHeightMm = Math.round(layoutConfig.height * 1000)
  const overLimitFixtures = entities.value
    .filter(e => e.kind === 'fixture' && e.modelId)
    .flatMap(e => {
      const model = fixtureModels.value.find(m => m.id === e.modelId)
      return model && model.height + 15 > boothHeightMm ? [{ name: e.name, model }] : []
    })
  if (overLimitFixtures.length) {
    renderError.value = `${overLimitFixtures.map(f => `${f.name}（${f.model.name}，${f.model.height} mm）`).join('、')} 超出展台限高，请更换型号或提高场馆限高后重试。`
    return
  }
  renderBusy.value = true
  renderError.value = ''
  renderStatus.value = '正在准备当前方案…'
  modelUrl.value = ''
  modelJob.value = null
  const request = ++renderRequest
  try {
    const artworkImages: Record<string, string> = {}
    if (artworkFaces.value.length) {
      if (activeView.value !== 'art') switchView('art')
      await nextTick()
      for (const face of artworkFaces.value) {
        artworkFaceId.value = face.id
        renderArt()
        const image = artCanvasRef.value?.toDataURL('image/jpeg', 0.88)
        if (image) {
          artworkImages[`${face.id}:front`] = image
          artworkImages[`${face.id}:back`] = image
        }
      }
    }
    const payload = buildFs62RenderPayload({
      width: layoutConfig.width,
      depth: layoutConfig.depth,
      height: layoutConfig.height,
      entities: entities.value,
      brief: { theme: artConfig.title, decor: [artConfig.subtitle, artConfig.brand].filter(Boolean).join(' · ') },
      artworkImages,
    })
    switchView('visual')
    renderStatus.value = '正在提交三维模型生成…'
    const designId = fs62BomDesignId(draftKey, auth.currentUser?.id ?? '')
    const sourceHash = await fs62SourceHash(fs62Source.value)
    const jobId = await submitFs62ModelJob(designId, payload, sourceHash)
    while (request === renderRequest) {
      await new Promise<void>(resolve => {
        renderPollTimer = setTimeout(resolve, 1200)
      })
      if (request !== renderRequest) return
      const job = await getFs62ModelJob(jobId)
      modelJob.value = job
      if (job.status === 'failed') throw new Error(job.errorMessage || '三维模型生成失败，请检查服务配置后重试。')
      if (job.status === 'succeeded' && job.modelUrl && job.previews) {
        modelUrl.value = job.modelUrl
        renderImages.value = job.previews
        renderCamera.value = 'right'
        renderStatus.value = '三维模型和三个视角效果图已生成并保存。'
        return
      }
    }
  } catch (error) {
    if (request === renderRequest) {
      renderError.value = error instanceof Error ? error.message : '渲染失败，请确认 FS62 本机工作台已启动。'
      renderStatus.value = ''
    }
  } finally {
    if (request === renderRequest) {
      renderBusy.value = false
      renderPollTimer = null
    }
  }
}

async function loadCanvasTemplates() {
  try {
    const templates = await listCanvasTemplatesApi()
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

function startCanvasPoll() {
  if (canvasPollTimer) clearInterval(canvasPollTimer)
  canvasPollTimer = setInterval(() => void refreshCanvasJob(), 2500)
}

async function refreshCanvasJob() {
  if (!canvasActiveJob.value || canvasPolling) return
  canvasPolling = true
  try {
    canvasActiveJob.value = await getCanvasArtworkJob(canvasActiveJob.value.jobId)
    if (['succeeded', 'partially_succeeded', 'failed'].includes(canvasActiveJob.value.status)) {
      if (canvasPollTimer) { clearInterval(canvasPollTimer); canvasPollTimer = null }
      if (canvasActiveJob.value.status === 'failed') {
        canvasPhase.value = 'failed'
        canvasError.value = '画面生成失败，请修改提示词后重试。'
      } else {
        canvasPhase.value = 'done'
      }
    }
  } catch {
    if (canvasPollTimer) { clearInterval(canvasPollTimer); canvasPollTimer = null }
  } finally {
    canvasPolling = false
  }
}

async function generateCanvasArtwork() {
  const prompt = canvasPrompt.value.trim()
  if (!prompt || canvasSubmitting.value) return
  canvasSubmitting.value = true
  canvasError.value = ''
  canvasPhase.value = 'idle'
  try {
    const offerResult = await createCanvasArtworkOffer(prompt)
    if (!offerResult.available) throw Object.assign(new Error(), { reason: 'MODEL_UNAVAILABLE' })
    const requestKey = crypto.randomUUID()
    const { jobId } = await submitCanvasArtworkJob(prompt, requestKey, offerResult.offer.id)
    canvasActiveJob.value = await getCanvasArtworkJob(jobId)
    const terminal = ['succeeded', 'partially_succeeded', 'failed'].includes(canvasActiveJob.value.status)
    if (terminal && canvasActiveJob.value.status === 'failed') {
      canvasPhase.value = 'failed'
      canvasError.value = '画面生成失败，请修改提示词后重试。'
    } else if (terminal) {
      canvasPhase.value = 'done'
    } else {
      canvasPhase.value = 'generating'
      startCanvasPoll()
    }
  } catch (err) {
    const e = err as { reason?: string; data?: { error?: { reason?: string } } } | null
    const reason = e?.reason ?? e?.data?.error?.reason
    canvasError.value = reason === 'MODEL_UNAVAILABLE'
      ? '当前 AI 画面生成暂不可用，请稍后再试。'
      : '提交失败，请稍后重试。'
  } finally {
    canvasSubmitting.value = false
  }
}
const activeView = computed<ViewTab>(() => {
  const requestedView = route.query.view
  return typeof requestedView === 'string' && VIEW_TABS.some(tab => tab.id === requestedView)
    ? requestedView as ViewTab
    : 'visual'
})
const activeCtrl = ref<CtrlTab>(activeView.value === 'art' ? 'art' : 'plan')
const draftKey = 'fs62.workbench.draft.v1'
const entities = ref<LayoutEntity[]>(templateEntities(layoutConfig))
const fs62Source = computed(() => ({
  layout: { ...layoutConfig },
  entities: entities.value,
  artwork: { ...artConfig },
  faces: faceArtwork,
}))
const structureSourceKey = ref('')
let sourceHashRequest = 0
watch(fs62Source, async source => {
  const request = ++sourceHashRequest
  const hash = await fs62SourceHash(source)
  if (request === sourceHashRequest) structureSourceKey.value = hash
}, { deep: true, immediate: true })
const artworkFaces = computed(() => entities.value.filter(entity => entity.kind === 'wall'))
const faceSpec = computed(() => {
  const face = artworkFaces.value.find(entity => entity.id === artworkFaceId.value)
  if (!face) return '—'
  return `${Math.abs(face.angle ?? 0) === 90 ? face.depth : face.width} × 2480 mm`
})
watch(artworkFaces, faces => {
  if (!faces.some(face => face.id === artworkFaceId.value)) artworkFaceId.value = faces[0]?.id ?? ''
}, { immediate: true })
const selectedEntityId = ref<string | null>(null)
const selectedEntity = computed(() => entities.value.find(entity => entity.id === selectedEntityId.value) ?? null)
const bomInput = computed(() => toBomLayout(layoutConfig, entities.value))
const structureEntities = computed(() => entities.value.filter(entity =>
  !entity.unconfirmed && entity.kind !== 'fixture',
))
const structurePayload = computed(() => buildFs62RenderPayload({
  ...layoutConfig,
  entities: structureEntities.value,
  brief: { theme: '', decor: '' },
  structureOnly: true,
}))
const structureLayoutKey = computed(() => JSON.stringify(structurePayload.value))
const structureHint = computed(() => {
  if (!auth.currentUser?.id) return '登录后即可查看实体框架。'
  if (!structureEntities.value.length) return '添加已确认的墙体、门或立柱后即可查看框架图。'
  const invalidWalls = outOfBoundsArchWalls(structureEntities.value, Math.round(layoutConfig.width * 1000), Math.round(layoutConfig.depth * 1000))
  return invalidWalls.length ? `${invalidWalls.map(wall => wall.name).join('、')}上的顶部造型超出展位边界，请先调整布局。` : ''
})
watch([activeView, draftReady, () => auth.currentUser?.id, structureLayoutKey, structureHint, structureRetry, structureSourceKey],
  ([view, ready, owner, , hint], _, onCleanup) => {
    structureModelUrl.value = ''
    structureModelError.value = ''
    structureModelBusy.value = false
    if (view !== 'framework' || !ready || !owner || !structureSourceKey.value || hint) return

    const userId = owner
    const payload = structurePayload.value
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    onCleanup(() => {
      cancelled = true
      clearTimeout(timer)
    })
    structureModelBusy.value = true

    async function poll(jobId: string) {
      const job = await getFs62ModelJob(jobId)
      if (cancelled) return
      if (job.status === 'failed') throw new Error(job.errorMessage || 'FS62 实体框架生成失败。')
      if (job.status === 'succeeded') {
        if (!job.modelUrl) throw new Error('未找到生成的框架模型。')
        structureModelUrl.value = job.modelUrl
        structureModelBusy.value = false
        return
      }
      timer = setTimeout(() => void poll(jobId).catch(showError), 1200)
    }

    async function generateStructureModel() {
      try {
        const designId = fs62BomDesignId(draftKey, userId)
        const sourceHash = await fs62SourceHash(fs62Source.value)
        if (cancelled) return
        const jobId = await submitFs62ModelJob(designId, payload, sourceHash, true)
        if (!cancelled) await poll(jobId)
      } catch (error) {
        showError(error)
      }
    }

    function showError(error: unknown) {
      if (cancelled) return
      const response = error as { data?: { error?: { reason?: string } } }
      structureModelError.value = response?.data?.error?.reason === 'FS62_RENDERER_UNAVAILABLE'
        ? '实体框架渲染服务暂不可用。'
        : response?.data ? '无法生成实体框架，请检查布局后重试。' : error instanceof Error ? error.message : '无法加载实体框架。'
      structureModelBusy.value = false
    }

    timer = setTimeout(() => void generateStructureModel(), 250)
  },
)
const { result, previewError, saveError, exportError, saving, downloading, saved, retry, save, download } = useFs62Bom(
  () => bomInput.value, () => artConfig.brand, () => activeView.value === 'bom', () => draftKey,
)
const currentStyle = computed(() => artworkStyles.value[artConfig.style] ?? artworkStyles.value['coast'] ?? Object.values(artworkStyles.value)[0] ?? DEFAULT_STYLES['coast']!)
const planCanvasRef = ref<HTMLCanvasElement | null>(null)
const artCanvasRef = ref<HTMLCanvasElement | null>(null)
const frameworkViewerRef = ref<InstanceType<typeof Fs62ModelViewer> | null>(null)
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
function switchView(view: ViewTab) {
  if (view === 'plan') {
    openLayout()
    return
  }
  void router.replace({ query: { view } })
  if (view === 'visual') void restoreRenderPreview()
  if (view === 'art') activeCtrl.value = 'art'
  else if (view === 'visual' || view === 'orbit' || view === 'framework' || view === 'bom') activeCtrl.value = 'plan'
  if (view === 'art') nextTick(() => {
    if (artCanvasRef.value?.parentElement) resizeObs?.observe(artCanvasRef.value.parentElement)
    renderArt()
  })
}
function setActiveControl(value: CtrlTab) {
  activeCtrl.value = value
  if (value === 'art') switchView('art')
  else if (activeView.value === 'art') switchView('plan')
}
function openLayout() {
  try { sessionStorage.setItem(FS62_LAYOUT_HANDOFF, JSON.stringify({ config: layoutConfig, entities: entities.value })) } catch { /* layout can open without a handoff */ }
  void router.push({ path: '/ai-workbench/fs62/workbench', query: { view: 'layout' } })
}
watch(() => route.query.view, value => {
  activeCtrl.value = value === 'art' ? 'art' : 'plan'
})
watch(() => layoutConfig.width, width => {
  if (width === 3) layoutConfig.stations = Math.min(layoutConfig.stations, 3)
})
watch([() => layoutConfig.width, () => layoutConfig.depth, () => layoutConfig.wings, () => layoutConfig.stations], () => {
  if (restoringHandoff.value) return
  entities.value = [...entities.value.filter(entity => !/^(rear-wall|left-wall|right-wall|left-column|right-column|display-\d+|hero-table)$/.test(entity.id)), ...templateEntities(layoutConfig)]
})
function updateSelectedEntity(patch: Partial<LayoutEntity>) {
  const entity = selectedEntity.value
  if (!entity) return
  Object.assign(entity, patch)
}
function addTopArch(wallId: string, arch: LayoutArch) {
  const wall = entities.value.find(entity => entity.id === wallId && entity.kind === 'wall')
  if (!wall) return
  wall.arches = [...(wall.arches ?? []), arch]
  selectedEntityId.value = wallId
}
function addLayoutEntity(kind: LayoutEntityKind, options: { name: string; depth?: number; height?: number; bare?: boolean; fixtureKind?: LayoutEntity['fixtureKind'] }) {
  const width = layoutConfig.width * 1000
  const depth = layoutConfig.depth * 1000
  const entity: LayoutEntity = {
    ...options, id: crypto.randomUUID(), kind,
    x: Math.max(0, width / 2 - 496), y: Math.max(0, depth / 2 - 31),
    width: kind === 'column' ? 62 : kind === 'fixture' ? 1200 : 992,
    depth: options.depth ?? (kind === 'fixture' ? 560 : 62), movable: true, angle: 0,
  }
  entities.value.push(entity)
  selectedEntityId.value = entity.id
}
function removeSelectedEntity() {
  if (!selectedEntityId.value) return
  entities.value = entities.value.filter(entity => entity.id !== selectedEntityId.value)
  selectedEntityId.value = null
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
  const rearW = bomInput.value.walls[0]?.length ?? 0, rearX = (widthMm - rearW) / 2, WT = 62
  ctx.fillStyle = '#344D5E'
  ctx.fillRect(px(rearX), py(0), pd(rearW), pd(WT))
  if (wings === 'both' || wings === 'left') ctx.fillRect(px(rearX), py(0), pd(WT), pd(992))
  if (wings === 'both' || wings === 'right') ctx.fillRect(px(rearX + rearW - WT), py(0), pd(WT), pd(992))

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
  if (wings !== 'none') handles.push([rearX, 992], [rearX + rearW, 992])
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
  ctx.fillText(`500 mm / 格 · 墙体模数 62 mm`, px(0), H - 2 * dpr)
}

function drawArtwork(ctx: CanvasRenderingContext2D, W: number, H: number) {
  const dpr = window.devicePixelRatio || 1
  const override = activeFaceArtwork.value
  const style = artworkStyles.value[override.style ?? artConfig.style] ?? currentStyle.value
  const accent = artConfig.accent || style.accent
  const brand = artConfig.brand || 'BRAND'
  const title = override.title || artConfig.title || '耳机新品发布，喜欢深蓝色'
  ctx.fillStyle = style.paper; ctx.fillRect(0, 0, W, H)
  if (override.image) {
    drawArtworkImage(ctx, override.image, 0, 0, W, H, true)
    return
  }
  const faceStyle = override.style ?? artConfig.style
  if (faceStyle === 'coast') {
    ctx.strokeStyle = style.marks; ctx.globalAlpha = 0.1; ctx.lineWidth = 0.5 * dpr
    for (let y = 0; y < H; y += 20 * dpr) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke() }
    ctx.globalAlpha = 1
    ctx.fillStyle = accent; ctx.fillRect(0, H - 7 * dpr, W, 7 * dpr)
    ctx.fillStyle = style.ink; ctx.font = `bold ${Math.round(H * 0.095)}px Arial,sans-serif`
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'
    ctx.fillText('EXHIBITION', W * 0.08, H * 0.07)
    ctx.fillStyle = accent; ctx.fillRect(W * 0.08, H * 0.21, W * 0.07, 2 * dpr)
    ctx.fillStyle = style.ink; ctx.font = `bold ${Math.round(H * 0.065)}px Arial,sans-serif`
    ctx.fillText(brand, W * 0.08, H * 0.25)
    ctx.fillStyle = style.marks; ctx.font = `${Math.round(H * 0.042)}px Arial,sans-serif`
    ctx.fillText('EDITORIAL', W * 0.08, H * 0.41)
    ctx.fillStyle = style.marks; ctx.font = `${Math.round(H * 0.034)}px Arial,sans-serif`
    ctx.fillText(title, W * 0.08, H * 0.5)
    if (artConfig.subtitle) {
      ctx.font = `${Math.round(H * 0.03)}px Arial,sans-serif`
      ctx.fillText(artConfig.subtitle, W * 0.08, H * 0.57)
    }
  } else if (faceStyle === 'launch') {
    ctx.fillStyle = accent; ctx.globalAlpha = 0.9; ctx.fillRect(W * 0.5, 0, W * 0.5, H * 0.72); ctx.globalAlpha = 1
    ctx.fillStyle = style.ink; ctx.font = `900 ${Math.round(H * 0.13)}px Arial,sans-serif`
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'
    ctx.fillText(brand, W * 0.06, H * 0.09); ctx.fillText('STUDIO', W * 0.06, H * 0.24)
    ctx.fillStyle = style.marks; ctx.font = `${Math.round(H * 0.038)}px Arial,sans-serif`
    ctx.fillText(title, W * 0.06, H * 0.44)
  } else if (artConfig.style === 'collage') {
    ctx.fillStyle = style.marks; ctx.globalAlpha = 0.06
    for (let i = 0; i < W / (5 * dpr); i++) for (let j = 0; j < H / (5 * dpr); j++) {
      ctx.beginPath(); ctx.arc(i * 5 * dpr, j * 5 * dpr, 1 * dpr, 0, Math.PI * 2); ctx.fill()
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = accent; ctx.fillRect(0, 0, W * 0.025, H); ctx.fillRect(0, H - 6 * dpr, W, 6 * dpr)
    ctx.fillStyle = style.ink; ctx.font = `bold ${Math.round(H * 0.085)}px Georgia,serif`
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'
    ctx.fillText(brand || 'ARCHIVE', W * 0.08, H * 0.1)
    ctx.fillStyle = style.marks; ctx.font = `${Math.round(H * 0.038)}px Georgia,serif`
    ctx.fillText(override.title || artConfig.subtitle || 'THE SUMMER COLLECTION', W * 0.08, H * 0.25)
  } else {
    const grad = ctx.createRadialGradient(W * 0.72, H * 0.28, 0, W * 0.72, H * 0.28, W * 0.6)
    grad.addColorStop(0, accent + '88'); grad.addColorStop(1, style.paper)
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = style.ink; ctx.font = `bold ${Math.round(H * 0.085)}px Arial,sans-serif`
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(brand || 'BEYOND', W * 0.08, H * 0.1)
    ctx.fillStyle = accent; ctx.font = `${Math.round(H * 0.048)}px Arial,sans-serif`
    ctx.fillText(title, W * 0.08, H * 0.23)
    ctx.strokeStyle = accent; ctx.lineWidth = 1 * dpr; ctx.globalAlpha = 0.35
    for (let r = 1; r <= 5; r++) { ctx.beginPath(); ctx.arc(W * 0.72, H * 0.5, r * W * 0.075, 0, Math.PI * 2); ctx.stroke() }
    ctx.globalAlpha = 1
  }
  if (artConfig.logo) drawArtworkImage(ctx, artConfig.logo, W * 0.78, H * 0.08, W * 0.14, H * 0.22)
  if (artConfig.product) drawArtworkImage(ctx, artConfig.product, W * 0.7, H * 0.42, W * 0.22, H * 0.42)
}

const artworkImageCache = new Map<string, HTMLImageElement>()
function drawArtworkImage(ctx: CanvasRenderingContext2D, src: string, x: number, y: number, width: number, height: number, cover = false) {
  let image = artworkImageCache.get(src)
  if (!image) {
    image = new Image()
    artworkImageCache.set(src, image)
    image.onload = () => { if (activeView.value === 'art') renderArt() }
    image.src = src
  }
  if (!image.complete || !image.naturalWidth) return
  const scale = cover ? Math.max(width / image.naturalWidth, height / image.naturalHeight) : Math.min(width / image.naturalWidth, height / image.naturalHeight)
  const drawWidth = image.naturalWidth * scale
  const drawHeight = image.naturalHeight * scale
  ctx.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight)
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

function downloadArtworkFace() {
  const canvas = artCanvasRef.value
  if (!canvas) return
  const anchor = document.createElement('a')
  anchor.href = canvas.toDataURL('image/png')
  anchor.download = `${artworkFaces.value.find(face => face.id === artworkFaceId.value)?.name ?? '画面'}-预览稿.png`
  anchor.click()
}

function persistDraft() {
  localStorage.setItem(draftKey, JSON.stringify({ layout: { ...layoutConfig }, artwork: { ...artConfig }, faces: faceArtwork, activeFace: artworkFaceId.value }))
}

onMounted(() => {
  listFs62FixtureModels().then(models => {
    fixtureModels.value = models
    fixtureModelsState.value = 'ready'
  }).catch(() => {
    fixtureModelsState.value = 'unavailable'
  })
  try {
    const saved = localStorage.getItem(draftKey)
    if (saved) {
      const d = JSON.parse(saved) as { layout?: Record<string, unknown>; artwork?: Record<string, unknown>; faces?: Record<string, FaceArtwork>; activeFace?: string }
      if (d.layout) Object.assign(layoutConfig, d.layout)
      if (d.artwork) Object.assign(artConfig, d.artwork)
      if (d.faces) Object.assign(faceArtwork, d.faces)
      if (d.activeFace) artworkFaceId.value = d.activeFace
    }
  } catch { /* invalid JSON */ }
   void loadCanvasTemplates()
  const handoff = sessionStorage.getItem(FS62_LAYOUT_HANDOFF)
  let renderOnOpen = route.query.generate === '1'
  nextTick(async () => {
    if (handoff) {
      restoringHandoff.value = true
      try {
        const data = JSON.parse(handoff) as { config?: Partial<TemplateLayout>; entities?: LayoutEntity[]; brief?: LayoutBrief }
        if (data.config) Object.assign(layoutConfig, data.config)
        await nextTick()
        if (data.entities) entities.value = data.entities
        if (data.brief) {
          artConfig.title = data.brief.theme
          artConfig.subtitle = data.brief.decor
        }
      } catch { /* use the current workbench draft */ }
      restoringHandoff.value = false
      sessionStorage.removeItem(FS62_LAYOUT_HANDOFF)
    }
    draftReady.value = true
    void restoreRenderPreview()
    if (activeView.value === 'art') renderArt()
    else { fitCanvas(planCanvasRef.value); renderPlan() }
    if (renderOnOpen) {
      renderOnOpen = false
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
  resizeObs?.disconnect()
  if (canvasPollTimer) clearInterval(canvasPollTimer)
  if (renderPollTimer) clearTimeout(renderPollTimer)
  renderRequest++
})
</script>

<template>
  <MainLayout>
    <main id="main-content" class="wb-page">

      <!-- Page header -->
      <div class="wb-top">
        <div>
          <div class="wb-crumb">FS62 Studio <span>/</span> 方案设计</div>
          <h1 class="wb-title">展台设计工作台</h1>
          <p class="wb-desc">从自己的方案或一个新想法开始。</p>
        </div>
        <div class="wb-page-actions">
          <Button variant="outline" size="sm" :disabled="saving" @click="save(persistDraft)">
            <Save class="size-4" aria-hidden="true" />
            {{ saving ? '保存中…' : saved ? `已保存 · v${saved.revision}` : '保存方案' }}
          </Button>
        </div>
      </div>
      <p v-if="saveError" class="mb-3 text-right text-sm text-destructive" role="alert">{{ saveError }}</p>

      <section class="wb-routes" aria-label="方案视图">
        <button v-for="tab in VIEW_TABS" :key="tab.id" class="wb-route" :class="{ 'wb-route--active': activeView === tab.id }"
          type="button" :aria-pressed="activeView === tab.id" @click="switchView(tab.id)">
          <span class="wb-route-text"><strong>{{ tab.label }}</strong><small>{{ tab.description }}</small></span>
        </button>
      </section>

      <!-- Main workspace -->
      <div class="wb-workspace">

        <!-- ── Left: Preview panel ── -->
        <section class="wb-preview card" aria-labelledby="wb-preview-h">
          <div class="wb-viewer-bar">
            <h2 id="wb-preview-h"><LayoutPanelLeft class="size-4" aria-hidden="true" /> 方案预览</h2>
            <span class="wb-viewer-hint">{{ activeView === 'plan' ? '可拖动展具 · 点击查看属性' : VIEW_TABS.find(tab => tab.id === activeView)?.label }}</span>
          </div>

          <!-- Placeholder views -->
          <div v-if="activeView === 'visual'" class="wb-render-view">
            <div v-if="renderImages[renderCamera]" class="wb-render-stage">
              <img :src="renderImages[renderCamera]" :alt="renderViews.find(view => view.id === renderCamera)?.label ?? '展台效果图'">
            </div>
          <Fs62WorkbenchEmptyView v-else view="visual" />
            <div v-if="Object.keys(renderImages).length" class="wb-render-cameras" aria-label="选择效果图视角">
              <button v-for="view in renderViews" :key="view.id" type="button" :aria-pressed="renderCamera === view.id" @click="renderCamera = view.id">
                <img v-if="renderImages[view.id]" :src="renderImages[view.id]" alt="">
                <span>{{ view.label }}</span>
              </button>
            </div>
            <a v-if="renderImages[renderCamera]" class="wb-render-download" :href="renderImages[renderCamera]" :download="`FS62-${renderCamera}.png`">下载当前视角</a>
            <p v-if="renderStatus" class="wb-render-status" role="status">{{ renderStatus }}</p>
            <p v-if="renderError" class="wb-render-error" role="alert">{{ renderError }}</p>
          </div>
          <div v-if="activeView === 'orbit'" class="wb-orbit-stage">
            <Fs62ModelViewer v-if="modelUrl" :src="modelUrl" />
            <Fs62WorkbenchEmptyView v-else view="orbit" />
            <p v-if="modelJob && ['pending', 'queued', 'running'].includes(modelJob.status)" class="wb-render-status" role="status">三维模型生成中…</p>
          </div>

          <!-- 平面布局 -->
          <Fs62WorkbenchPlanView v-if="activeView === 'plan'">
            <canvas ref="planCanvasRef" class="wb-canvas" aria-label="展台平面布局图" />
          </Fs62WorkbenchPlanView>

          <!-- 画面稿 -->
          <Fs62WorkbenchArtView v-if="activeView === 'art'" :spec="faceSpec" :face="artworkFaces.find(face => face.id === artworkFaceId)?.name ?? '连续品牌背墙'" @download="downloadArtworkFace">
            <canvas ref="artCanvasRef" class="wb-canvas" aria-label="画面稿预览" />
          </Fs62WorkbenchArtView>

          <!-- 框架图 -->
          <Fs62WorkbenchFrameworkView v-if="activeView === 'framework'" :ready="Boolean(structureModelUrl)" @reset="frameworkViewerRef?.resetView()">
            <Fs62ModelViewer v-if="structureModelUrl" ref="frameworkViewerRef" :src="structureModelUrl" :show-controls="false" />
            <div v-else class="wb-framework-status">
              <p v-if="structureModelError" role="alert">{{ structureModelError }}</p>
              <p v-else role="status">{{ structureHint || (structureModelBusy ? '正在使用 FS62 实体零件组装框架模型…' : '正在准备结构模型…') }}</p>
              <Button v-if="structureModelError" variant="outline" size="sm" @click="structureRetry++">重试</Button>
            </div>
          </Fs62WorkbenchFrameworkView>

          <Fs62BomPanel v-if="activeView === 'bom'" :result="result" :error="previewError" :export-error="exportError" :downloading="downloading" :revision="saved?.revision" @retry="retry" @download="download" />

          <div class="wb-preview-foot">
            <p class="wb-hint">
              {{ layoutConfig.width * 1000 }} × {{ layoutConfig.depth * 1000 }} mm ·
              总高 {{ result?.heightMm ?? TOTAL_HEIGHT_MM }} mm · {{ bomInput.walls.length }} 道墙 ·
              {{ bomInput.fixtures.length }} 件展具
            </p>
          </div>
        </section>

        <!-- ── Right: Controls panel ── -->
        <Fs62LayoutControls
          class="card"
          :width="layoutConfig.width" :depth="layoutConfig.depth" :height="layoutConfig.height" :wings="layoutConfig.wings"
          :stations="layoutConfig.stations" :entities="entities" :selected="selectedEntity" :checks="[]" :summary="''"
          :brief="{ theme: artConfig.title, decor: artConfig.subtitle }"
          :active-tab="activeCtrl === 'plan' ? 'layout' : 'art'" :height-mm="result?.heightMm ?? TOTAL_HEIGHT_MM" :rendering="renderBusy" :has-render="Boolean(renderImages[renderCamera])"
          :fixture-models="fixtureModels" :fixture-models-state="fixtureModelsState"
          @update:width="layoutConfig.width = $event" @update:depth="layoutConfig.depth = $event" @update:height="layoutConfig.height = $event"
           @update:wings="layoutConfig.wings = $event" @update:stations="layoutConfig.stations = $event"
           @update:brief="artConfig.title = $event.theme; artConfig.subtitle = $event.decor"
           @update:active-tab="setActiveControl($event === 'layout' ? 'plan' : 'art')"
          @render-artwork="persistDraft(); switchView('art'); nextTick(renderArt)"
          @generate-render="generateRender"
           @add="addLayoutEntity" @add-top-arch="addTopArch" @select="selectedEntityId = $event" @update-selected="updateSelectedEntity" @remove-selected="removeSelectedEntity"
        >
          <template #art>
            <div class="wb-art-settings">
              <section class="wb-art-settings-section">
                <h3>画面设计</h3>
                <ToggleGroup :model-value="artConfig.source" type="single" class="wb-art-source" @update:model-value="(value) => { if (value) artConfig.source = value as 'official' | 'ai' }">
                  <ToggleGroupItem value="official" variant="outline" class="wb-art-source-option">官方模板</ToggleGroupItem>
                  <ToggleGroupItem value="ai" variant="outline" class="wb-art-source-option">AI 自定义画面</ToggleGroupItem>
                </ToggleGroup>
              </section>
              <template v-if="artConfig.source === 'official'">
                <div class="wb-style-grid">
                  <Button v-for="(style, key) in artworkStyles" :key="key" type="button" variant="outline" :class="['wb-style-card', artConfig.style === key && 'active']" @click="artConfig.style = key; nextTick(renderArt)">
                    <div class="wb-style-swatch" :style="{ background: style.paper }"><span :style="{ background: style.accent }" /><i :style="{ background: style.ink }" /></div>
                    <span><strong>{{ style.name }}</strong><small>{{ style.desc }}</small></span>
                  </Button>
                </div>
                <label class="wb-color-row">强调色 <Input type="color" :model-value="artConfig.accent || currentStyle.accent" @update:model-value="artConfig.accent = String($event); nextTick(renderArt)" /><Button variant="link" size="sm" @click="artConfig.accent = ''; nextTick(renderArt)">恢复风格原色</Button></label>
                <p class="wb-art-hint">调整重点色块、线条和光晕，选色后自动刷新画面稿。</p>
              </template>
              <template v-else>
                <label class="wb-art-prompt"><span>画面生成提示词</span><Textarea v-model="canvasPrompt" rows="3" maxlength="360" :disabled="canvasSubmitting || canvasPhase === 'generating'" placeholder="例如：医药展，蓝白配色，细胞显微纹理，干净且有留白" /></label>
                <p class="wb-art-hint">描述颜色、图案和氛围。每次生成都会换一套构图，主墙、侧墙等分别设计。</p>
                <Button :disabled="!canvasPrompt.trim() || canvasSubmitting || canvasPhase === 'generating'" @click="generateCanvasArtwork">{{ canvasSubmitting || canvasPhase === 'generating' ? '正在生成整套画面…' : '生成整套画面' }}</Button>
                <p v-if="canvasError" class="wb-art-error" role="alert">{{ canvasError }}</p>
                <p v-else-if="canvasPhase === 'generating'" class="wb-art-hint" role="status">正在按展台布局设计各面画面，请稍候。</p>
                <p v-else-if="canvasPhase === 'done'" class="wb-art-success" role="status">✓ 整套画面已生成，可在画面稿视图中逐面查看。</p>
              </template>
              <section class="wb-art-settings-section">
                <h3>品牌与商品</h3>
                <p class="wb-art-hint">更新画面稿后，品牌、标题和商品素材会自动排版到画面上。</p>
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
              </section>
              <section class="wb-art-settings-section wb-face-settings">
                <h3>单面画面</h3>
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
                <p v-if="artworkError" class="wb-art-error" role="alert">{{ artworkError }}</p>
              </section>
            </div>
          </template>
        </Fs62LayoutControls>
      </div>
    </main>
  </MainLayout>
</template>

<style scoped>
.wb-page { width: min(100% - 2rem, 1280px); flex: 1; margin: 0 auto; padding: 1.5rem 0 4rem; }

/* ── Header ── */
.wb-top { display: flex; align-items: flex-end; justify-content: space-between; gap: 1rem; margin: 1.5rem 0 1.25rem; }
.wb-crumb { display: flex; align-items: center; gap: .4rem; color: hsl(var(--muted-foreground)); font-size: .75rem; }
.wb-crumb span { opacity: .5; }
.wb-title { margin: .3rem 0 0; font-size: clamp(1.5rem, 3vw, 2rem); font-weight: 600; letter-spacing: -.04em; }
.wb-desc { margin: .4rem 0 0; color: hsl(var(--muted-foreground)); font-size: .88rem; }
.wb-page-actions { display: flex; gap: .5rem; flex-shrink: 0; }

/* ── Route cards ── */
.wb-routes { display: grid; grid-template-columns: repeat(6, minmax(0,1fr)); gap: .55rem; margin-bottom: .75rem; }
.wb-route { min-width: 0; display: flex; align-items: center; padding: .7rem .8rem; border: 1px solid hsl(var(--border)); border-radius: .65rem; background: hsl(var(--card)); cursor: pointer; text-align: left; transition: border-color .15s, background .15s; }
.wb-route:hover { border-color: hsl(var(--muted-foreground) / .55); background: hsl(var(--muted) / .45); }
.wb-route--active { border-color: hsl(var(--warning)); background: hsl(var(--warning) / .07); }
.wb-route:focus-visible { outline: 2px solid hsl(var(--ring)); outline-offset: 2px; }
.wb-route-text { display: grid; gap: .2rem; min-width: 0; }
.wb-route-text strong { overflow: hidden; color: hsl(var(--foreground)); font-size: .8rem; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.wb-route-text small { overflow: hidden; color: hsl(var(--muted-foreground)); font-size: .7rem; text-overflow: ellipsis; white-space: nowrap; }

/* ── Workspace ── */
.wb-workspace { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: .8rem; align-items: start; }
.card { border: 1px solid hsl(var(--border)); border-radius: .9rem; background: hsl(var(--card)); overflow: hidden; }

/* ── Preview panel ── */
.wb-preview { display: flex; flex-direction: column; }
.wb-render-view { display: grid; gap: .65rem; padding: .7rem; }
.wb-render-stage { display: grid; min-height: 320px; place-items: center; overflow: hidden; border-radius: .55rem; background: hsl(var(--muted) / .2); }
.wb-render-stage img { display: block; width: 100%; max-height: 68vh; object-fit: contain; }
.wb-render-cameras { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; }
.wb-render-cameras button { display: grid; gap: .3rem; overflow: hidden; padding: .35rem; border: 1px solid hsl(var(--border)); border-radius: .45rem; background: hsl(var(--card)); color: hsl(var(--muted-foreground)); font-size: .68rem; cursor: pointer; }
.wb-render-cameras button[aria-pressed="true"] { border-color: hsl(var(--primary)); color: hsl(var(--foreground)); }
.wb-render-cameras img { width: 100%; height: 4rem; object-fit: cover; }
.wb-render-download { justify-self: start; color: hsl(var(--primary)); font-size: .75rem; text-decoration: none; }
.wb-render-download:hover { text-decoration: underline; }
.wb-render-status,.wb-render-error { margin: 0; font-size: .75rem; }
.wb-render-status { color: hsl(var(--muted-foreground)); }
.wb-render-error { color: hsl(var(--destructive)); }
.wb-viewer-bar { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: .7rem 1rem; border-bottom: 1px solid hsl(var(--border)); }
.wb-viewer-bar h2 { display: flex; align-items: center; gap: .4rem; margin: 0; font-size: .88rem; font-weight: 600; }
.wb-viewer-hint { color: hsl(var(--muted-foreground)); font-size: .75rem; }
.wb-framework-status { display: flex; height: 100%; flex-direction: column; align-items: center; justify-content: center; gap: .75rem; padding: 2rem; color: hsl(var(--muted-foreground)); font-size: .82rem; text-align: center; }

.wb-canvas { display: block; width: 100%; height: 100%; }

/* ── BOM view ── */
.wb-preview-foot { padding: .5rem .9rem; border-top: 1px solid hsl(var(--border)); }

.wb-hint { margin: 0; font-size: .75rem; color: hsl(var(--muted-foreground)); line-height: 1.6; }
.wb-art-settings { display: grid; gap: .75rem; }
.wb-art-settings-section { display: grid; gap: .45rem; }
.wb-art-settings-section h3 { margin: 0; font-size: .84rem; font-weight: 650; }
.wb-art-source { display: grid; grid-template-columns: 1fr 1fr; gap: .35rem; }
.wb-art-source-option { min-height: 2rem; height: auto; border-color: hsl(var(--border)); border-radius: .4rem; color: hsl(var(--muted-foreground)); font-size: .72rem; font-weight: 400; }
.wb-art-source-option[data-state="on"] { border-color: hsl(var(--warning)); background: hsl(var(--warning) / .1); color: hsl(var(--foreground)); }
.wb-style-grid { display: grid; grid-template-columns: 1fr 1fr; gap: .45rem; }
.wb-style-card { display: grid; height: auto; gap: .35rem; padding: .4rem; border-radius: .5rem; text-align: left; white-space: normal; }
.wb-style-card > span { justify-self: stretch; text-align: left; }
.wb-style-card.active { border-color: hsl(var(--primary)); box-shadow: 0 0 0 1px hsl(var(--primary)); }
.wb-style-swatch { position: relative; height: 3rem; overflow: hidden; border: 1px solid hsl(var(--border)); border-radius: .3rem; }
.wb-style-swatch span { position: absolute; right: 0; bottom: 0; left: 0; height: 28%; opacity: .85; }
.wb-style-swatch i { position: absolute; top: 30%; left: 10%; width: 50%; height: 8%; opacity: .5; }
.wb-style-card > span { display: grid; gap: .1rem; }
.wb-style-card strong { font-size: .72rem; }
.wb-style-card small,.wb-art-hint { color: hsl(var(--muted-foreground)); font-size: .68rem; line-height: 1.5; }
.wb-color-row { display: flex; align-items: center; gap: .4rem; font-size: .72rem; }
.wb-color-row :deep(input[type="color"]) { width: 2.4rem; height: 2.4rem; padding: .2rem; }
.wb-art-prompt { display: grid; gap: .3rem; font-size: .72rem; }
.wb-art-prompt :deep(input) { height: 2.4rem; font-size: .75rem; }
.wb-art-prompt :deep(textarea) { min-height: 4.5rem; padding: .45rem .55rem; font-size: .75rem; resize: vertical; }
.wb-art-upload-row { display: flex; align-items: center; gap: .45rem; }
.wb-art-upload-row :deep(button[aria-label]) { padding: .75rem; }
.wb-face-settings { padding-top: .7rem; border-top: 1px solid hsl(var(--border)); }
.wb-face-select { width: 100%; min-height: 2.4rem; padding: .4rem .55rem; border: 1px solid hsl(var(--input)); border-radius: .4rem; background: hsl(var(--background)); color: hsl(var(--foreground)); font-size: .75rem; }

.wb-art-error { color: hsl(var(--destructive)); font-size: .72rem; }
.wb-art-success { color: hsl(var(--primary)); font-size: .72rem; }

@media (max-width: 1024px) { .wb-workspace { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 1100px) { .wb-routes { grid-template-columns: repeat(3, minmax(0,1fr)); } }
@media (max-width: 700px) { .wb-routes { grid-template-columns: 1fr 1fr; } .wb-top { flex-direction: column; align-items: flex-start; } }
@media (max-width: 480px) { .wb-routes { grid-template-columns: 1fr; } }
</style>
