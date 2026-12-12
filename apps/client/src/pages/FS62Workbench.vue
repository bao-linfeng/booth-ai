<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Download, Grid3x3, LayoutPanelLeft, Package, RotateCcw, Save } from 'lucide-vue-next'
import MainLayout from '@/layouts/MainLayout.vue'
import { Button } from '@/components/ui/button'
import { FRAME_WIDTH_MM, REAR_PANELS, TOTAL_HEIGHT_MM, type BomConfig, type BomResult, calcBom, downloadBomXlsx } from '@/lib/fs62-bom'
import { listCanvasTemplatesApi, type CanvasTemplate } from '@/services/api/canvas-templates'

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
const VIEW_TABS: { id: ViewTab; label: string }[] = [
  { id: 'orbit', label: '360° 查看' }, { id: 'visual', label: '效果图' },
  { id: 'plan', label: '平面布局' },   { id: 'art', label: '画面稿' },
  { id: 'framework', label: '框架图' }, { id: 'bom', label: '方案清单' },
]
const WINGS_OPTIONS = [
  { value: 'both', label: '左右都有' }, { value: 'left', label: '仅左侧' },
  { value: 'right', label: '仅右侧' }, { value: 'none', label: '仅后墙' },
] as const
const WALL_TYPES = [
  { name: '标准布画面墙', desc: '单排实体框', color: '#514782' },
  { name: '厚展示墙',     desc: '双排实体框 · 默认 310 mm 端框', color: '#aaa2a9' },
  { name: '裸框隔断',     desc: '可见框孔', color: '#788991' },
  { name: '62 立柱',      desc: 'W3094 · 用于连接墙端', color: '#4c786a' },
]

const router = useRouter()

const layoutConfig = reactive({
  width: 6, depth: 3, height: 2.5,
  wings: 'both' as 'both' | 'left' | 'right' | 'none',
  outer: true, rearPanels: 5,
  stations: 6, carpet: 'gray' as 'gray' | 'charcoal' | 'sand', category: 'audio',
})
const artConfig = reactive({
  style: 'coast' as StyleKey, source: 'official' as 'official' | 'ai',
  accent: '', brand: '', title: '', subtitle: '',
})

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
const activeView = ref<ViewTab>('visual')
const activeCtrl = ref<CtrlTab>('plan')
const saveOk = ref(false)

const bom = computed<BomResult>(() => calcBom(layoutConfig as Partial<BomConfig>))
const groupedBom = computed(() => {
  const groups: Record<string, typeof bom.value.rows> = {}
  for (const row of bom.value.rows) { if (!groups[row.group]) groups[row.group] = []; groups[row.group]!.push(row) }
  return groups
})
const currentStyle = computed(() => artworkStyles.value[artConfig.style] ?? artworkStyles.value['coast'] ?? Object.values(artworkStyles.value)[0] ?? DEFAULT_STYLES['coast']!)
const validStations = computed(() => Array.from({ length: layoutConfig.width === 3 ? 3 : 6 }, (_, i) => i + 1))
const previewArtLabel = computed(() => {
  const rearW = (REAR_PANELS[layoutConfig.width] ?? 5) * FRAME_WIDTH_MM
  return `MCZ-02 · ${rearW} × 2480 mm`
})

const planCanvasRef = ref<HTMLCanvasElement | null>(null)
const artCanvasRef = ref<HTMLCanvasElement | null>(null)
const frameworkCanvasRef = ref<HTMLCanvasElement | null>(null)
const frameworkView = reactive({ yaw: -0.62, pitch: 0.42, zoom: 1 })
const frameworkDrag = reactive({ active: false, x: 0, y: 0 })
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
function renderFramework() {
  const cv = frameworkCanvasRef.value; if (!cv) return
  fitCanvas(cv); const ctx = cv.getContext('2d'); if (!ctx) return
  drawFramework(ctx, cv.width, cv.height)
}
function switchView(view: ViewTab) {
  if (view === 'plan') {
    void router.push('/ai-workbench/fs62/layout')
    return
  }
  activeView.value = view
  if (view === 'art') nextTick(renderArt)
  else if (view === 'framework') nextTick(renderFramework)
}
watch([() => JSON.stringify(layoutConfig), () => JSON.stringify(artConfig)], () => {
  if (activeView.value === 'art') nextTick(renderArt)
  else if (activeView.value === 'framework') nextTick(renderFramework)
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

  const { wings } = layoutConfig, rearP = REAR_PANELS[layoutConfig.width] ?? 5
  const rearW = rearP * 992, rearX = (widthMm - rearW) / 2, WT = 62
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
  const style = currentStyle.value
  const accent = artConfig.accent || style.accent
  const brand = artConfig.brand || 'BRAND'
  ctx.fillStyle = style.paper; ctx.fillRect(0, 0, W, H)
  if (artConfig.style === 'coast') {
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
    ctx.fillText(artConfig.title || '耳机新品发布，喜欢深蓝色', W * 0.08, H * 0.5)
  } else if (artConfig.style === 'launch') {
    ctx.fillStyle = accent; ctx.globalAlpha = 0.9; ctx.fillRect(W * 0.5, 0, W * 0.5, H * 0.72); ctx.globalAlpha = 1
    ctx.fillStyle = style.ink; ctx.font = `900 ${Math.round(H * 0.13)}px Arial,sans-serif`
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'
    ctx.fillText(brand, W * 0.06, H * 0.09); ctx.fillText('STUDIO', W * 0.06, H * 0.24)
    ctx.fillStyle = style.marks; ctx.font = `${Math.round(H * 0.038)}px Arial,sans-serif`
    ctx.fillText('NEW ARRIVAL', W * 0.06, H * 0.44)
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
    ctx.fillText('THE SUMMER COLLECTION', W * 0.08, H * 0.25)
  } else {
    const grad = ctx.createRadialGradient(W * 0.72, H * 0.28, 0, W * 0.72, H * 0.28, W * 0.6)
    grad.addColorStop(0, accent + '88'); grad.addColorStop(1, style.paper)
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = style.ink; ctx.font = `bold ${Math.round(H * 0.085)}px Arial,sans-serif`
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(brand || 'BEYOND', W * 0.08, H * 0.1)
    ctx.fillStyle = accent; ctx.font = `${Math.round(H * 0.048)}px Arial,sans-serif`
    ctx.fillText('THE SURFACE', W * 0.08, H * 0.23)
    ctx.strokeStyle = accent; ctx.lineWidth = 1 * dpr; ctx.globalAlpha = 0.35
    for (let r = 1; r <= 5; r++) { ctx.beginPath(); ctx.arc(W * 0.72, H * 0.5, r * W * 0.075, 0, Math.PI * 2); ctx.stroke() }
    ctx.globalAlpha = 1
  }
}

type FrameworkPoint = [number, number, number]
type FrameworkSegment = { from: FrameworkPoint; to: FrameworkPoint; kind: 'frame' | 'connector' }

function drawFramework(ctx: CanvasRenderingContext2D, W: number, H: number) {
  const dpr = window.devicePixelRatio || 1
  const width = layoutConfig.width
  const depth = layoutConfig.depth
  const rearPanels = REAR_PANELS[width] ?? Math.max(2, width - 1)
  const rearWidth = rearPanels * 0.992
  const height = Math.min(2.48, layoutConfig.height)
  const floorDepth = Math.max(2.4, depth)
  const frameColor = '#8e9aa0'
  const connectorColor = '#456c67'
  const floorColor = '#c9d5d0'
  const stageColor = '#edf2ef'
  const segments: FrameworkSegment[] = []

  const addSegment = (from: FrameworkPoint, to: FrameworkPoint, kind: FrameworkSegment['kind'] = 'frame') => {
    segments.push({ from, to, kind })
  }
  const addWall = (startX: number, startY: number, direction: 'x' | 'y', length: number) => {
    const count = Math.max(1, Math.round(length / 0.992))
    const step = length / count
    for (let index = 0; index <= count; index++) {
      const distance = index * step
      const x = direction === 'x' ? startX + distance : startX
      const y = direction === 'y' ? startY + distance : startY
      addSegment([x, y, 0], [x, y, height])
      if (index < count) {
        const nextX = direction === 'x' ? x + step : x
        const nextY = direction === 'y' ? y + step : y
        addSegment([x, y, 0], [nextX, nextY, 0], 'connector')
        addSegment([x, y, height], [nextX, nextY, height], 'connector')
      }
      if (index < count) {
        for (let level = 0.5; level < height; level += 0.5) {
          const nextX = direction === 'x' ? x + step : x
          const nextY = direction === 'y' ? y + step : y
          addSegment([x, y, level], [nextX, nextY, level], 'connector')
        }
      }
    }
  }

  const rearLeft = -rearWidth / 2
  const rearY = floorDepth / 2 - 0.08
  addWall(rearLeft, rearY, 'x', rearWidth)
  if (layoutConfig.wings === 'both' || layoutConfig.wings === 'left') addWall(rearLeft, rearY, 'y', 0.992)
  if (layoutConfig.wings === 'both' || layoutConfig.wings === 'right') addWall(rearLeft + rearWidth, rearY, 'y', 0.992)

  const yaw = frameworkView.yaw
  const pitch = frameworkView.pitch
  const cosYaw = Math.cos(yaw)
  const sinYaw = Math.sin(yaw)
  const cosPitch = Math.cos(pitch)
  const sinPitch = Math.sin(pitch)
  const project = (point: FrameworkPoint): [number, number, number] => {
    const [x, y, z] = point
    const horizontal = x * cosYaw - y * sinYaw
    const depthAxis = x * sinYaw + y * cosYaw
    return [horizontal, -z * cosPitch + depthAxis * sinPitch, depthAxis]
  }
  const bounds = [
    [-width / 2, -floorDepth / 2, 0], [width / 2, -floorDepth / 2, 0],
    [width / 2, floorDepth / 2, 0], [-width / 2, floorDepth / 2, 0],
    [rearLeft, rearY, height], [rearLeft + rearWidth, rearY, height],
  ] as FrameworkPoint[]
  const projectedBounds = bounds.map(project)
  const rangeX = Math.max(...projectedBounds.map(point => point[0])) - Math.min(...projectedBounds.map(point => point[0]))
  const rangeY = Math.max(...projectedBounds.map(point => point[1])) - Math.min(...projectedBounds.map(point => point[1]))
  const scale = Math.min((W / dpr - 72) / rangeX, (H / dpr - 56) / rangeY) * frameworkView.zoom * dpr
  const centerX = W / 2 - ((Math.min(...projectedBounds.map(point => point[0])) + Math.max(...projectedBounds.map(point => point[0]))) / 2) * scale
  const centerY = H / 2 - ((Math.min(...projectedBounds.map(point => point[1])) + Math.max(...projectedBounds.map(point => point[1]))) / 2) * scale
  const toScreen = (point: FrameworkPoint): [number, number, number] => {
    const [x, y, depthValue] = project(point)
    return [centerX + x * scale, centerY + y * scale, depthValue]
  }

  ctx.fillStyle = stageColor; ctx.fillRect(0, 0, W, H)
  const floor = [
    toScreen([-width / 2, -floorDepth / 2, 0]), toScreen([width / 2, -floorDepth / 2, 0]),
    toScreen([width / 2, floorDepth / 2, 0]), toScreen([-width / 2, floorDepth / 2, 0]),
  ]
  ctx.beginPath(); floor.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath()
  ctx.fillStyle = floorColor; ctx.fill(); ctx.strokeStyle = '#aabbb4'; ctx.lineWidth = dpr; ctx.stroke()

  segments
    .map(segment => ({ segment, from: toScreen(segment.from), to: toScreen(segment.to) }))
    .sort((a, b) => (b.from[2] + b.to[2]) / 2 - (a.from[2] + a.to[2]) / 2)
    .forEach(({ segment, from, to }) => {
      ctx.beginPath(); ctx.moveTo(from[0], from[1]); ctx.lineTo(to[0], to[1])
      ctx.strokeStyle = segment.kind === 'connector' ? connectorColor : frameColor
      ctx.lineWidth = (segment.kind === 'connector' ? 2.1 : 4.4) * dpr
      ctx.lineCap = 'round'; ctx.stroke()
    })

  const jointPoints = segments.flatMap(segment => [segment.from, segment.to])
  const uniqueJoints = new Map<string, FrameworkPoint>()
  for (const point of jointPoints) uniqueJoints.set(point.map(value => value.toFixed(3)).join(','), point)
  for (const point of uniqueJoints.values()) {
    const [x, y] = toScreen(point)
    ctx.beginPath(); ctx.arc(x, y, 3.2 * dpr, 0, Math.PI * 2)
    ctx.fillStyle = connectorColor; ctx.fill()
  }

  ctx.fillStyle = '#61716f'; ctx.font = `${Math.max(10, Math.round(11 * dpr))}px system-ui, sans-serif`
  ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'
  ctx.fillText(`${rearPanels} 片后墙框 · ${bom.value.frameCount} 片实体框`, 18 * dpr, H - 15 * dpr)
  ctx.textAlign = 'right'; ctx.fillText(`${width} × ${depth} m · 总高 ${Math.round(height * 1000)} mm`, W - 18 * dpr, H - 15 * dpr)
}

function resetFrameworkView() {
  frameworkView.yaw = -0.62; frameworkView.pitch = 0.42; frameworkView.zoom = 1
  nextTick(renderFramework)
}
function startFrameworkDrag(event: PointerEvent) {
  frameworkDrag.active = true; frameworkDrag.x = event.clientX; frameworkDrag.y = event.clientY
  frameworkCanvasRef.value?.setPointerCapture(event.pointerId)
}
function moveFrameworkDrag(event: PointerEvent) {
  if (!frameworkDrag.active) return
  frameworkView.yaw += (event.clientX - frameworkDrag.x) * 0.012
  frameworkView.pitch = Math.max(0.12, Math.min(1.05, frameworkView.pitch + (event.clientY - frameworkDrag.y) * 0.009))
  frameworkDrag.x = event.clientX; frameworkDrag.y = event.clientY
  renderFramework()
}
function endFrameworkDrag(event: PointerEvent) {
  frameworkDrag.active = false
  if (frameworkCanvasRef.value?.hasPointerCapture(event.pointerId)) frameworkCanvasRef.value.releasePointerCapture(event.pointerId)
}
function zoomFramework(event: WheelEvent) {
  frameworkView.zoom = Math.max(0.72, Math.min(1.55, frameworkView.zoom * (event.deltaY > 0 ? 0.92 : 1.08)))
  renderFramework()
}
function keyFramework(event: KeyboardEvent) {
  if (event.key === 'Home' || event.key === '0') { event.preventDefault(); resetFrameworkView(); return }
  if (event.key === '+' || event.key === '=') { event.preventDefault(); frameworkView.zoom = Math.min(1.55, frameworkView.zoom * 1.08); renderFramework() }
  if (event.key === '-' || event.key === '_') { event.preventDefault(); frameworkView.zoom = Math.max(0.72, frameworkView.zoom * 0.92); renderFramework() }
}

function downloadExcel() {
  try { downloadBomXlsx(layoutConfig as Partial<BomConfig>, bom.value, artConfig.brand || undefined) }
  catch (e) { console.error(e) }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined
function saveProject() {
  try {
    localStorage.setItem('fs62.workbench.draft.v1', JSON.stringify({ layout: { ...layoutConfig }, artwork: { ...artConfig } }))
    saveOk.value = true; clearTimeout(saveTimer); saveTimer = setTimeout(() => { saveOk.value = false }, 2000)
  } catch { /* storage full */ }
}

onMounted(() => {
  try {
    const saved = localStorage.getItem('fs62.workbench.draft.v1')
    if (saved) {
      const d = JSON.parse(saved) as { layout?: Record<string, unknown>; artwork?: Record<string, unknown> }
      if (d.layout) Object.assign(layoutConfig, d.layout)
      if (d.artwork) Object.assign(artConfig, d.artwork)
    }
  } catch { /* invalid JSON */ }
   void loadCanvasTemplates()
  nextTick(() => { fitCanvas(planCanvasRef.value); renderPlan() })
  resizeObs = new ResizeObserver(() => {
    if (activeView.value === 'plan') { fitCanvas(planCanvasRef.value); renderPlan() }
    else if (activeView.value === 'art') { fitCanvas(artCanvasRef.value); renderArt() }
    else if (activeView.value === 'framework') { fitCanvas(frameworkCanvasRef.value); renderFramework() }
  })
  if (planCanvasRef.value?.parentElement) resizeObs.observe(planCanvasRef.value.parentElement)
  if (frameworkCanvasRef.value?.parentElement) resizeObs.observe(frameworkCanvasRef.value.parentElement)
})
onUnmounted(() => { resizeObs?.disconnect(); clearTimeout(saveTimer) })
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
          <Button variant="outline" size="sm" as="a" href="/ai-workbench/fs62" target="_blank" rel="noopener">
            ChatGPT 画面样例
          </Button>
          <Button variant="outline" size="sm" disabled>公司 API</Button>
          <Button variant="outline" size="sm" @click="saveProject">
            <Save class="size-4" aria-hidden="true" />
            {{ saveOk ? '已保存 ✓' : '保存方案' }}
          </Button>
        </div>
      </div>

      <!-- Route entry cards -->
      <section class="wb-routes" aria-label="选择设计起点">
        <button class="wb-route" type="button" @click="router.push('/ai-workbench/fs62')">
          <span class="wb-route-icon" aria-hidden="true">📷</span>
          <span class="wb-route-text"><strong>我有现成方案</strong><small>上传多角度图片，在平面图上调整墙体</small></span>
          <span aria-hidden="true">→</span>
        </button>
        <button class="wb-route" type="button" @click="router.push('/ai-workbench/fs62')">
          <span class="wb-route-icon" aria-hidden="true">⚡</span>
          <span class="wb-route-text"><strong>我想先看几个方案</strong><small>填面积和需求或参考图，每轮看三套 AI 概念</small></span>
          <span aria-hidden="true">→</span>
        </button>
        <button class="wb-route wb-route--active" type="button" @click="router.push('/ai-workbench/fs62/layout')">
          <span class="wb-route-icon" aria-hidden="true">📐</span>
          <span class="wb-route-text"><strong>我想自己画平面</strong><small>先摆墙体和展具，再写主题与装饰要求</small></span>
          <span aria-hidden="true">→</span>
        </button>
        <button class="wb-route" type="button" @click="switchView('art'); activeCtrl = 'art'">
          <span class="wb-route-icon" aria-hidden="true">🎨</span>
          <span class="wb-route-text"><strong>墙面平面设计</strong><small>选官方模板或输入提示词，支持逐面编辑</small></span>
          <span aria-hidden="true">→</span>
        </button>
      </section>

      <!-- Main workspace -->
      <div class="wb-workspace">

        <!-- ── Left: Preview panel ── -->
        <section class="wb-preview card" aria-labelledby="wb-preview-h">
          <div class="wb-viewer-bar">
            <h2 id="wb-preview-h"><LayoutPanelLeft class="size-4" aria-hidden="true" /> 方案预览</h2>
            <div class="wb-view-tabs" role="group" aria-label="预览内容">
              <button v-for="tab in VIEW_TABS" :key="tab.id" type="button"
                :class="['wb-view-tab', activeView === tab.id && 'wb-view-tab--active']"
                :aria-pressed="activeView === tab.id"
                @click="switchView(tab.id as ViewTab)"
              >{{ tab.label }}</button>
            </div>
          </div>

          <!-- Placeholder views -->
          <div v-show="['orbit','visual'].includes(activeView)" class="wb-view-empty" role="status">
            <Grid3x3 class="wb-empty-icon" aria-hidden="true" />
            <p v-if="activeView === 'orbit'">生成带三维模型的效果图后，可在此旋转查看。</p>
            <p v-else>完成平面设置后，点击「生成效果图」查看三维渲染。</p>
          </div>

          <!-- 平面布局 -->
          <div v-show="activeView === 'plan'" class="wb-plan-view">
            <canvas ref="planCanvasRef" class="wb-canvas" aria-label="展台平面布局图" />
          </div>

          <!-- 画面稿 -->
          <div v-show="activeView === 'art'" class="wb-art-view">
            <div class="wb-art-label">
              <span>连续品牌背墙 · 内侧</span>
              <span class="wb-art-spec">{{ previewArtLabel }}</span>
            </div>
            <canvas ref="artCanvasRef" class="wb-canvas" aria-label="画面稿预览" />
            <div class="wb-art-foot">
              <button class="wb-text-btn" type="button">↓ 下载本面预览稿</button>
            </div>
          </div>

          <!-- 框架图 -->
          <div v-show="activeView === 'framework'" class="wb-framework-view">
            <div class="wb-framework-toolbar">
              <div>
                <strong>FS62 结构预览</strong>
                <span>拖动旋转 · 滚轮缩放 · Home 重置</span>
              </div>
              <button class="wb-reset-view" type="button" @click="resetFrameworkView">
                <RotateCcw class="size-3.5" aria-hidden="true" /> 重置视角
              </button>
            </div>
            <div class="wb-framework-canvas-wrap">
              <canvas
                ref="frameworkCanvasRef"
                class="wb-framework-canvas"
                tabindex="0"
                aria-label="FS62 展台框架图，可拖动旋转"
                @pointerdown="startFrameworkDrag"
                @pointermove="moveFrameworkDrag"
                @pointerup="endFrameworkDrag"
                @pointercancel="endFrameworkDrag"
                @wheel.prevent="zoomFramework"
                @keydown="keyFramework"
              />
            </div>
            <div class="wb-framework-help">
              <span><i class="wb-key wb-key--frame" aria-hidden="true" />实体直框与立柱</span>
              <span><i class="wb-key wb-key--connector" aria-hidden="true" />连接与紧固件</span>
              <span>当前配置：{{ bom.frameCount }} 片实体框 · {{ bom.wingCount + 1 }} 道墙</span>
            </div>
          </div>

          <!-- 方案清单 -->
          <div v-show="activeView === 'bom'" class="wb-bom-view">
            <div class="wb-bom-header">
              <div v-if="!bom.errors.length" class="wb-bom-summary">
                <strong>{{ bom.frameCount }}</strong> 片实体框 ·
                <strong>{{ bom.deskCount + 1 }}</strong> 件展具 ·
                <strong>{{ bom.area }}</strong> m² 地毯净面积
              </div>
              <p v-else class="wb-bom-error" role="alert">{{ bom.errors[0] }}</p>
              <Button size="sm" variant="outline" :disabled="bom.errors.length > 0" @click="downloadExcel">
                <Download class="size-4" aria-hidden="true" /> 下载 Excel
              </Button>
            </div>
            <div class="wb-bom-scroll">
              <table class="wb-bom-table">
                <thead><tr><th>物料</th><th>料号</th><th>规格</th><th>数量</th></tr></thead>
                <tbody>
                  <template v-for="(rows, group) in groupedBom" :key="group">
                    <tr class="wb-bom-grp"><td colspan="4">{{ group }}</td></tr>
                    <tr v-for="row in rows" :key="row.sku + row.name">
                      <td>{{ row.name }}</td>
                      <td class="wb-mono">{{ row.sku || '—' }}</td>
                      <td class="wb-muted">{{ row.spec }}</td>
                      <td class="wb-qty"><strong>{{ row.qty }}</strong> {{ row.unit }}</td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
            <details class="wb-bom-notes">
              <summary>▶ 待核对项目</summary>
              <ul>
                <li>画面包边及裁切损耗待下单前复核。</li>
                <li>现场固定、加固和用电配件按搭建条件另核。</li>
              </ul>
            </details>
          </div>

          <div class="wb-preview-foot">
            <p class="wb-hint">
              {{ layoutConfig.width * 1000 }} × {{ layoutConfig.depth * 1000 }} mm ·
              总高 {{ TOTAL_HEIGHT_MM }} mm · {{ bom.wingCount + 1 }} 道墙 ·
              {{ bom.deskCount + 1 }} 件展具 · 0 道门槛 · 0 处拱形
            </p>
          </div>
        </section>

        <!-- ── Right: Controls panel ── -->
        <section class="wb-ctrl-panel card" aria-labelledby="wb-ctrl-h">
          <div class="wb-ctrl-bar">
            <h2 id="wb-ctrl-h"><Package class="size-4" aria-hidden="true" /> 方案微调</h2>
            <div class="wb-ctrl-tabs" role="group">
              <button type="button" :class="['wb-ctrl-tab', activeCtrl === 'art' && 'wb-ctrl-tab--active']" @click="activeCtrl = 'art'">画面设置</button>
              <button type="button" :class="['wb-ctrl-tab', activeCtrl === 'plan' && 'wb-ctrl-tab--active']" @click="activeCtrl = 'plan'">布局设置</button>
            </div>
          </div>

          <!-- 布局设置 -->
          <div v-show="activeCtrl === 'plan'" class="wb-ctrl-body">
            <div class="wb-ctrl-row">
              <span class="wb-ctrl-lbl">展台限高</span>
              <div class="wb-inline-input">
                <input class="wb-num" type="number" min="2400" max="6000" step="50"
                  :value="Math.round(layoutConfig.height * 1000)"
                  @change="(e) => { layoutConfig.height = Number((e.target as HTMLInputElement).value) / 1000 }" />
                <span class="wb-unit">mm</span>
              </div>
            </div>
            <p class="wb-hint">搭建合地面总高 {{ TOTAL_HEIGHT_MM }} mm</p>

            <div class="wb-ctrl-sec">
              <h3>展台尺寸</h3>
              <div class="wb-ctrl-row"><span class="wb-ctrl-lbl">正面宽</span>
                <select class="wb-select" v-model.number="layoutConfig.width">
                  <option :value="3">3 米</option><option :value="4">4 米</option>
                  <option :value="5">5 米</option><option :value="6">6 米</option>
                </select>
              </div>
              <div class="wb-ctrl-row"><span class="wb-ctrl-lbl">展位进深</span>
                <select class="wb-select" v-model.number="layoutConfig.depth">
                  <option :value="3">3 米</option><option :value="4">4 米</option>
                </select>
              </div>
            </div>

            <div class="wb-ctrl-sec">
              <h3>侧墙布局</h3>
              <div class="wb-pills">
                <button v-for="opt in WINGS_OPTIONS" :key="opt.value" type="button"
                  :class="['wb-pill', layoutConfig.wings === opt.value && 'wb-pill--on']"
                  @click="(layoutConfig.wings as string) = opt.value">{{ opt.label }}</button>
              </div>
            </div>

            <div class="wb-ctrl-sec">
              <h3>同时试听的人数</h3>
              <div class="wb-pills">
                <button v-for="n in validStations" :key="n" type="button"
                  :class="['wb-pill', layoutConfig.stations === n && 'wb-pill--on']"
                  @click="layoutConfig.stations = n">{{ n }} 人</button>
              </div>
            </div>

            <div class="wb-ctrl-sec">
              <h3>添加墙体</h3>
              <div class="wb-wall-list">
                <div v-for="wt in WALL_TYPES" :key="wt.name" class="wb-wall-item">
                  <span class="wb-wall-swatch" :style="{ background: wt.color }" aria-hidden="true" />
                  <span class="wb-wall-desc"><strong>{{ wt.name }}</strong><small>{{ wt.desc }}</small></span>
                  <button class="wb-add-btn" type="button" aria-label="`添加 ${wt.name}`">+</button>
                </div>
              </div>
            </div>

            <div class="wb-ctrl-sec">
              <h3>门模块</h3>
              <p class="wb-ctrl-lbl" style="margin-bottom:.4rem">成品门尺寸</p>
              <select class="wb-select">
                <option>992 × 2480 mm</option><option>992 × 2418 mm</option><option>992 × 1984 mm</option>
              </select>
              <button class="wb-add-btn-full" type="button" style="margin-top:.5rem">添加成品门 +</button>
            </div>

            <div class="wb-ctrl-actions">
              <button class="wb-action-sec" type="button" @click="activeCtrl = 'art'">填写主题与装饰</button>
              <button class="wb-action-sec" type="button">检查三维布局</button>
              <Button @click="activeCtrl = 'art'; switchView('art')">画面设计 →</Button>
            </div>
          </div>

          <!-- 画面设置 -->
          <div v-show="activeCtrl === 'art'" class="wb-ctrl-body">
            <div class="wb-ctrl-sec">
              <h3>画面设计</h3>
              <div class="wb-pills">
                <button type="button" :class="['wb-pill', artConfig.source === 'official' && 'wb-pill--on']" @click="artConfig.source = 'official'">官方模板</button>
                <button type="button" :class="['wb-pill', artConfig.source === 'ai' && 'wb-pill--on']" @click="artConfig.source = 'ai'">AI 自定义画面</button>
              </div>
            </div>

            <div class="wb-style-grid">
              <button v-for="(style, key) in artworkStyles" :key="key" type="button"
                :class="['wb-style-card', artConfig.style === key && 'wb-style-card--on']"
                @click="artConfig.style = key; nextTick(renderArt)">
                <div class="wb-style-swatch">
                  <div :style="{ background: style.paper, position: 'relative', width: '100%', height: '100%' }">
                    <div :style="{ position:'absolute', bottom:0, left:0, right:0, height:'28%', background: style.accent, opacity:'.85' }" />
                    <div :style="{ position:'absolute', top:'30%', left:'10%', right:'40%', height:'8%', background: style.ink, opacity:'.5', borderRadius:'2px' }" />
                  </div>
                </div>
                <div class="wb-style-info"><strong>{{ style.name }}</strong><small>{{ style.desc }}</small></div>
              </button>
            </div>

            <div class="wb-ctrl-row" style="flex-wrap:wrap;gap:.5rem">
              <span class="wb-ctrl-lbl">强调色</span>
              <input type="color" class="wb-color-input"
                :value="artConfig.accent || currentStyle.accent"
                @input="(e) => { artConfig.accent = (e.target as HTMLInputElement).value; nextTick(renderArt) }" />
              <button class="wb-text-btn" type="button" @click="artConfig.accent = ''; nextTick(renderArt)">
                <RotateCcw class="size-3" aria-hidden="true" /> 恢复风格原色
              </button>
            </div>
            <p class="wb-hint">调整重点色块、线条和光晕，选色后自动刷新画面稿。</p>
            <button class="wb-text-btn" type="button" @click="switchView('art')">逐面修改</button>

            <div class="wb-ctrl-sec">
              <h3>品牌与商品</h3>
              <p class="wb-hint">更新画面稿后，品牌、标题和商品素材会自动排版到画面上。</p>
              <label class="wb-ctrl-field">
                <span>品牌名称</span>
                <input class="wb-input" placeholder="输入品牌名" v-model="artConfig.brand" @input="nextTick(renderArt)" />
              </label>
            </div>

            <div class="wb-ctrl-actions">
              <Button variant="outline" @click="switchView('art'); nextTick(renderArt)">更新画面稿</Button>
              <Button @click="switchView('visual')">生成效果图</Button>
            </div>
          </div>
        </section>
      </div>
    </main>
  </MainLayout>
</template>

<style scoped>
.wb-page { width: min(100% - 2rem, 1280px); margin: 0 auto; padding: 1.5rem 0 4rem; }

/* ── Header ── */
.wb-top { display: flex; align-items: flex-end; justify-content: space-between; gap: 1rem; margin: 1.5rem 0 1.25rem; }
.wb-crumb { display: flex; align-items: center; gap: .4rem; color: hsl(var(--muted-foreground)); font-size: .75rem; }
.wb-crumb span { opacity: .5; }
.wb-title { margin: .3rem 0 0; font-size: clamp(1.5rem, 3vw, 2rem); font-weight: 600; letter-spacing: -.04em; }
.wb-desc { margin: .4rem 0 0; color: hsl(var(--muted-foreground)); font-size: .88rem; }
.wb-page-actions { display: flex; gap: .5rem; flex-shrink: 0; }

/* ── Route cards ── */
.wb-routes { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: .6rem; margin-bottom: 1.1rem; }
.wb-route { display: flex; align-items: center; gap: .7rem; padding: .65rem .8rem; border: 1px solid hsl(var(--border)); border-radius: .65rem; background: hsl(var(--card)); cursor: pointer; text-align: left; transition: border-color .15s, background .15s; }
.wb-route:hover { border-color: hsl(var(--primary) / .5); background: hsl(var(--primary) / .04); }
.wb-route--active { border-color: hsl(var(--primary)); background: hsl(var(--primary) / .05); }
.wb-route-icon { font-size: 1.1rem; flex-shrink: 0; }
.wb-route-text { flex: 1; display: grid; gap: .18rem; }
.wb-route-text strong { font-size: .82rem; font-weight: 600; color: hsl(var(--foreground)); }
.wb-route-text small { font-size: .72rem; color: hsl(var(--muted-foreground)); }

/* ── Workspace ── */
.wb-workspace { display: grid; grid-template-columns: 1fr 360px; gap: .8rem; align-items: start; }
.card { border: 1px solid hsl(var(--border)); border-radius: .9rem; background: hsl(var(--card)); overflow: hidden; }

/* ── Preview panel ── */
.wb-preview { display: flex; flex-direction: column; }
.wb-viewer-bar { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: .7rem 1rem; border-bottom: 1px solid hsl(var(--border)); }
.wb-viewer-bar h2 { display: flex; align-items: center; gap: .4rem; margin: 0; font-size: .88rem; font-weight: 600; }
.wb-view-tabs { display: flex; gap: .2rem; flex-wrap: wrap; }
.wb-view-tab { padding: .3rem .6rem; border: 1px solid transparent; border-radius: .4rem; background: none; color: hsl(var(--muted-foreground)); font-size: .77rem; cursor: pointer; transition: all .15s; }
.wb-view-tab:hover { background: hsl(var(--muted)); color: hsl(var(--foreground)); }
.wb-view-tab--active { border-color: hsl(var(--border)); background: hsl(var(--background)); color: hsl(var(--foreground)); font-weight: 500; }

/* ── View areas ── */
.wb-view-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1rem; padding: 3rem 2rem; min-height: 320px; color: hsl(var(--muted-foreground)); text-align: center; }
.wb-empty-icon { width: 2.5rem; height: 2.5rem; opacity: .4; }
.wb-plan-view, .wb-art-view { position: relative; min-height: 380px; }
.wb-canvas { display: block; width: 100%; height: 100%; position: absolute; top: 0; left: 0; }
.wb-plan-view, .wb-art-view { height: 400px; }
.wb-art-label { display: flex; justify-content: space-between; align-items: center; padding: .5rem .8rem; border-bottom: 1px solid hsl(var(--border)); font-size: .78rem; }
.wb-art-spec { color: hsl(var(--muted-foreground)); }
.wb-art-view { display: flex; flex-direction: column; height: auto; }
.wb-art-view .wb-canvas { position: static; height: 340px; width: 100%; }
.wb-art-foot { padding: .4rem .8rem; border-top: 1px solid hsl(var(--border)); display: flex; gap: .5rem; }

/* ── Framework view ── */
.wb-framework-view { display: flex; flex-direction: column; min-height: 400px; }
.wb-framework-toolbar { display: flex; align-items: center; justify-content: space-between; gap: .8rem; padding: .65rem .9rem; border-bottom: 1px solid hsl(var(--border)); }
.wb-framework-toolbar div { display: grid; gap: .15rem; }
.wb-framework-toolbar strong { font-size: .8rem; font-weight: 600; }
.wb-framework-toolbar span { color: hsl(var(--muted-foreground)); font-size: .7rem; }
.wb-reset-view { display: inline-flex; align-items: center; gap: .3rem; padding: .35rem .55rem; border: 1px solid hsl(var(--border)); border-radius: .4rem; background: hsl(var(--card)); color: hsl(var(--muted-foreground)); font-size: .72rem; cursor: pointer; }
.wb-reset-view:hover { border-color: hsl(var(--primary) / .6); color: hsl(var(--foreground)); background: hsl(var(--muted) / .55); }
.wb-framework-canvas-wrap { position: relative; height: 400px; min-height: 320px; overflow: hidden; background: hsl(var(--muted) / .2); }
.wb-framework-canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; outline-offset: -3px; }
.wb-framework-canvas:active { cursor: grabbing; }
.wb-framework-canvas:focus-visible { outline: 2px solid hsl(var(--primary)); }
.wb-framework-help { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem 1rem; padding: .55rem .9rem; border-top: 1px solid hsl(var(--border)); color: hsl(var(--muted-foreground)); font-size: .7rem; }
.wb-framework-help span { display: inline-flex; align-items: center; gap: .35rem; }
.wb-key { width: .55rem; height: .55rem; border-radius: .12rem; }
.wb-key--frame { background: #8e9aa0; }
.wb-key--connector { background: #456c67; }

/* ── BOM view ── */
.wb-bom-view { display: flex; flex-direction: column; }
.wb-bom-header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: .7rem 1rem; border-bottom: 1px solid hsl(var(--border)); }
.wb-bom-summary strong { color: hsl(var(--foreground)); }
.wb-bom-summary { font-size: .82rem; color: hsl(var(--muted-foreground)); }
.wb-bom-error { font-size: .82rem; color: hsl(var(--destructive)); }
.wb-bom-scroll { overflow-y: auto; max-height: 380px; }
.wb-bom-table { width: 100%; border-collapse: collapse; font-size: .8rem; }
.wb-bom-table th { padding: .45rem .7rem; text-align: left; color: hsl(var(--muted-foreground)); font-weight: 500; font-size: .72rem; border-bottom: 1px solid hsl(var(--border)); position: sticky; top: 0; background: hsl(var(--card)); }
.wb-bom-table td { padding: .4rem .7rem; border-bottom: 1px solid hsl(var(--border) / .5); vertical-align: middle; }
.wb-bom-grp td { font-weight: 600; font-size: .78rem; background: hsl(var(--muted) / .5); padding: .35rem .7rem; color: hsl(var(--foreground)); }
.wb-mono { font-family: ui-monospace, monospace; font-size: .75rem; color: hsl(var(--muted-foreground)); }
.wb-muted { color: hsl(var(--muted-foreground)); max-width: 220px; }
.wb-qty { white-space: nowrap; }
.wb-qty strong { color: hsl(var(--foreground)); }
.wb-qty span { color: hsl(var(--muted-foreground)); font-size: .75rem; }
.wb-bom-notes { padding: .5rem .8rem; border-top: 1px solid hsl(var(--border)); font-size: .78rem; color: hsl(var(--muted-foreground)); }
.wb-bom-notes summary { cursor: pointer; font-weight: 500; }
.wb-bom-notes ul { margin: .4rem 0 0 1rem; display: grid; gap: .3rem; }
.wb-preview-foot { padding: .5rem .9rem; border-top: 1px solid hsl(var(--border)); }

/* ── Controls panel ── */
.wb-ctrl-panel { display: flex; flex-direction: column; }
.wb-ctrl-bar { display: flex; align-items: center; justify-content: space-between; gap: .5rem; padding: .7rem .9rem; border-bottom: 1px solid hsl(var(--border)); }
.wb-ctrl-bar h2 { display: flex; align-items: center; gap: .4rem; margin: 0; font-size: .88rem; font-weight: 600; }
.wb-ctrl-tabs { display: flex; }
.wb-ctrl-tab { padding: .3rem .65rem; border: 1px solid hsl(var(--border)); background: none; color: hsl(var(--muted-foreground)); font-size: .78rem; cursor: pointer; }
.wb-ctrl-tab:first-child { border-radius: .4rem 0 0 .4rem; }
.wb-ctrl-tab:last-child { border-radius: 0 .4rem .4rem 0; border-left: none; }
.wb-ctrl-tab--active { background: hsl(var(--foreground)); color: hsl(var(--background)); border-color: hsl(var(--foreground)); }
.wb-ctrl-body { padding: .8rem .9rem; display: flex; flex-direction: column; gap: .7rem; overflow-y: auto; max-height: calc(100vh - 320px); }
.wb-ctrl-sec h3 { margin: 0 0 .5rem; font-size: .8rem; font-weight: 600; color: hsl(var(--foreground)); }
.wb-ctrl-sec { display: grid; gap: .4rem; }
.wb-ctrl-row { display: flex; align-items: center; gap: .6rem; }
.wb-ctrl-lbl { font-size: .78rem; color: hsl(var(--muted-foreground)); flex-shrink: 0; min-width: 4rem; }
.wb-inline-input { display: flex; align-items: center; gap: .3rem; }
.wb-num { width: 5rem; height: 2rem; padding: 0 .4rem; border: 1px solid hsl(var(--input)); border-radius: .4rem; font-size: .82rem; background: hsl(var(--background)); }
.wb-unit { font-size: .75rem; color: hsl(var(--muted-foreground)); }
.wb-select { height: 2rem; border: 1px solid hsl(var(--input)); border-radius: .4rem; padding: 0 .5rem; font-size: .82rem; background: hsl(var(--background)); color: hsl(var(--foreground)); cursor: pointer; flex: 1; }
.wb-pills { display: flex; flex-wrap: wrap; gap: .3rem; }
.wb-pill { padding: .28rem .65rem; border: 1px solid hsl(var(--border)); border-radius: 999px; background: none; color: hsl(var(--muted-foreground)); font-size: .76rem; cursor: pointer; transition: all .15s; }
.wb-pill:hover { border-color: hsl(var(--primary) / .6); color: hsl(var(--foreground)); }
.wb-pill--on { border-color: hsl(var(--primary)); background: hsl(var(--primary) / .08); color: hsl(var(--foreground)); font-weight: 500; }
.wb-wall-list { display: grid; gap: .4rem; }
.wb-wall-item { display: flex; align-items: center; gap: .55rem; }
.wb-wall-swatch { width: 1rem; height: 1rem; border-radius: .2rem; flex-shrink: 0; }
.wb-wall-desc { flex: 1; display: grid; gap: .1rem; }
.wb-wall-desc strong { font-size: .78rem; font-weight: 600; }
.wb-wall-desc small { font-size: .7rem; color: hsl(var(--muted-foreground)); }
.wb-add-btn { width: 1.5rem; height: 1.5rem; border: 1px solid hsl(var(--border)); border-radius: .3rem; background: none; color: hsl(var(--muted-foreground)); font-size: 1rem; line-height: 1; cursor: pointer; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.wb-add-btn:hover { border-color: hsl(var(--primary)); color: hsl(var(--primary)); }
.wb-add-btn-full { width: 100%; padding: .4rem; border: 1px dashed hsl(var(--border)); border-radius: .4rem; background: none; color: hsl(var(--muted-foreground)); font-size: .8rem; cursor: pointer; }
.wb-add-btn-full:hover { border-color: hsl(var(--primary)); color: hsl(var(--primary)); }
.wb-ctrl-actions { display: grid; gap: .4rem; padding-top: .4rem; border-top: 1px solid hsl(var(--border)); margin-top: .2rem; }
.wb-action-sec { padding: .45rem .7rem; border: 1px solid hsl(var(--border)); border-radius: .5rem; background: none; color: hsl(var(--muted-foreground)); font-size: .8rem; cursor: pointer; text-align: left; }
.wb-action-sec:hover { background: hsl(var(--muted)); }

/* ── Style grid (artwork) ── */
.wb-style-grid { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem; }
.wb-style-card { display: flex; flex-direction: column; gap: .4rem; padding: .5rem; border: 1.5px solid hsl(var(--border)); border-radius: .6rem; background: none; cursor: pointer; text-align: left; transition: border-color .15s; }
.wb-style-card:hover { border-color: hsl(var(--primary) / .5); }
.wb-style-card--on { border-color: hsl(var(--primary)); box-shadow: 0 0 0 1px hsl(var(--primary)); }
.wb-style-swatch { width: 100%; aspect-ratio: 2/1; border-radius: .35rem; overflow: hidden; border: 1px solid hsl(var(--border)); }
.wb-style-info { display: grid; gap: .1rem; }
.wb-style-info strong { font-size: .78rem; font-weight: 600; }
.wb-style-info small { font-size: .68rem; color: hsl(var(--muted-foreground)); }
.wb-color-input { width: 2rem; height: 2rem; border: 1px solid hsl(var(--border)); border-radius: .35rem; padding: .1rem; cursor: pointer; }
.wb-ctrl-field { display: grid; gap: .3rem; font-size: .8rem; font-weight: 500; }
.wb-input { height: 2.1rem; width: 100%; border: 1px solid hsl(var(--input)); border-radius: .4rem; padding: 0 .6rem; font-size: .82rem; background: hsl(var(--background)); color: hsl(var(--foreground)); }
.wb-input::placeholder { color: hsl(var(--muted-foreground)); }
.wb-hint { margin: 0; font-size: .75rem; color: hsl(var(--muted-foreground)); line-height: 1.6; }
.wb-text-btn { background: none; border: none; color: hsl(var(--primary)); font-size: .78rem; cursor: pointer; padding: 0; display: inline-flex; align-items: center; gap: .25rem; }
.wb-text-btn:hover { text-decoration: underline; }

@media (max-width: 1024px) { .wb-workspace { grid-template-columns: 1fr; } }
@media (max-width: 700px) { .wb-routes { grid-template-columns: 1fr 1fr; } .wb-top { flex-direction: column; align-items: flex-start; } }
@media (max-width: 480px) { .wb-routes { grid-template-columns: 1fr; } }
@media (max-width: 560px) { .wb-framework-canvas-wrap { height: 330px; min-height: 280px; } .wb-framework-toolbar { align-items: flex-start; } .wb-framework-toolbar span { max-width: 12rem; } }
</style>
