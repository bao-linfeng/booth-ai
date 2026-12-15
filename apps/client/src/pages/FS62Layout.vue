<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ArrowLeft, Save, ZoomIn, ZoomOut } from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import MainLayout from '@/layouts/MainLayout.vue'
import { Button } from '@/components/ui/button'
import type { BoothPlan } from '@/services/api/booth-design'
import Fs62BomPanel from '@/features/fs62-layout/Fs62BomPanel.vue'
import Fs62PlanCanvas from '@/features/fs62-layout/Fs62PlanCanvas.vue'
import Fs62LayoutControls from '@/features/fs62-layout/Fs62LayoutControls.vue'
import { FS62_LAYOUT_DRAFT, FS62_LAYOUT_HANDOFF, templateEntities, toBomLayout, type TemplateLayout } from '@/features/fs62-layout/bom-layout'
import { inwardArchSide } from '@/features/fs62-layout/arch-geometry'
import { useFs62Bom } from '@/features/fs62-layout/useFs62Bom'
import type { GeneratedLayoutDraft, LayoutArch, LayoutBrief, LayoutEntity, LayoutEntityKind } from '@/features/fs62-layout/types'
import { listFs62FixtureModels, type Fs62FixtureModel } from '@/services/api/fs62-bom'

const route = useRoute()
const router = useRouter()
const GENERATED_KEY = 'fs62.generated-plan.v1'

const config = reactive<TemplateLayout>({ width: 6, depth: 3, height: 2.5, wings: 'both', stations: 6, carpet: 'gray' })
const entities = ref<LayoutEntity[]>([])
const selectedId = ref<string | null>(null)
const selectedArch = ref<{ wallId: string; index: number } | null>(null)
const draftId = ref('default')
const entrance = ref<GeneratedLayoutDraft['entrance']>('bottom')
const summary = ref('')
const checks = ref<string[]>([])
const brief = ref<LayoutBrief>({ theme: '', decor: '' })
const activeTab = ref<'layout' | 'art'>('layout')

const fixtureModels = ref<Fs62FixtureModel[]>([])
const fixtureModelsState = ref<'loading' | 'ready' | 'unavailable'>('loading')
const zoom = ref(1)
const view = computed(() => route.query.layoutView === 'bom' ? 'bom' : 'plan')
const activeModule = computed<string>(() => {
  const requested = route.query.layoutView
  return requested === 'bom' ? 'bom' : 'plan'
})
function showView(value: 'plan' | 'bom') {
  activeTab.value = 'layout'
  void router.replace({ query: { ...route.query, view: 'layout', layoutView: value } })
}
function showWorkbenchView(value: 'orbit' | 'visual' | 'art' | 'framework') {
  persistDraft()
  persistLayoutHandoff()
  void router.push({ path: '/ai-workbench/fs62/workbench', query: { view: value } })
}

function persistLayoutHandoff() {
  try {
    sessionStorage.setItem(FS62_LAYOUT_HANDOFF, JSON.stringify({
      config: { ...config },
      entities: entities.value,
      brief: { ...brief.value },
    }))
  } catch { /* workbench can open without a handoff */ }
}

function generateRender() {
  persistDraft()
  persistLayoutHandoff()
  void router.push({ path: '/ai-workbench/fs62/workbench', query: { view: 'visual', generate: '1' } })
}
function setActiveTab(value: 'layout' | 'art') {
  activeTab.value = value
  if (value === 'art') showWorkbenchView('art')
}

const selected = computed(() => entities.value.find(entity => entity.id === selectedId.value) ?? null)
const ready = ref(false)
const { result, previewError, saveError, exportError, saving, downloading, saved, retry, save, download } = useFs62Bom(
  () => {
    const layout = toBomLayout(config, entities.value, checks.value)
    if (brief.value.theme || brief.value.decor) layout.brief = brief.value
    return layout
  },
  () => brief.value.theme.trim() || 'FS62 布局方案',
  () => ready.value && view.value === 'bom',
  () => `${FS62_LAYOUT_DRAFT}.${draftId.value}`,
)
const infoLine = computed(() => {
  const size = `${Math.round(config.width * 1000)} × ${Math.round(config.depth * 1000)} mm`
  if (result.value) return `${size} · 总高 ${result.value.heightMm} mm · ${result.value.walls} 道墙 · ${result.value.fixtures} 件展具 · ${result.value.doors} 樘门 · ${result.value.arches} 处拱形`
  return `${size} · ${entities.value.filter(entity => entity.kind === 'wall').length} 道墙 · ${entities.value.filter(entity => entity.kind === 'fixture').length} 件展具`
})

function fromGeneratedPlan(plan: BoothPlan, width: number, depth: number, height: number): LayoutEntity[] {
  config.width = width; config.depth = depth; config.height = height
  const toMm = (part: { x: number; y: number; width: number; depth: number }) => ({ x: Math.round(part.x * width), y: Math.round(part.y * depth), width: Math.round(part.width * width), depth: Math.round(part.depth * depth) })
  const mapped: LayoutEntity[] = []
  plan.walls.forEach((part, index) => {
    const footprint = toMm(part)
    const vertical = footprint.width < footprint.depth
    if (part.lengthMm) {
      if (vertical) {
        footprint.depth = Math.min(part.lengthMm, depth * 1000)
        footprint.y = Math.min(footprint.y, depth * 1000 - footprint.depth)
      } else {
        footprint.width = Math.min(part.lengthMm, width * 1000)
        footprint.x = Math.min(footprint.x, width * 1000 - footprint.width)
      }
      checks.value.push(`「${part.name || '识别墙体'}」墙长按识别到的标注/场地边界 ${part.lengthMm} mm 绘制，来源及现场尺寸待复核。`)
    }
    mapped.push({ id: `generated-wall-${index}`, name: part.name || '识别墙体', kind: 'wall', ...footprint, movable: true, unconfirmed: true })
  })
  for (const structure of plan.topStructures) {
    const wall = mapped[structure.hostWall]
    if (!wall || wall.kind !== 'wall') {
      checks.value.push(`「${structure.name}」未能匹配依附墙，顶部构件位置待核。`)
      continue
    }
    const vertical = Math.abs(wall.angle ?? (wall.width < wall.depth ? 90 : 0)) === 90
    const span = Math.min(structure.spanMm, vertical ? wall.depth : wall.width)
    const reach = structure.reachMm
    const direction = structure.direction
    const inward = inwardArchSide(wall, width * 1000, depth * 1000)
    const side: -1 | 1 = vertical
      ? direction === 'left' ? 1 : direction === 'right' ? -1 : inward
      : direction === 'front' ? 1 : direction === 'back' ? -1 : inward
    wall.arches = [...(wall.arches ?? []), { span, reach, offset: Math.min(structure.offsetMm, Math.max(0, (vertical ? wall.depth : wall.width) - span)), side }]
    checks.value.push(`「${structure.name}」按图片投影添加至「${wall.name}」，伸出方向、弧段连接及尺寸待复核。`)
  }
  plan.storageRooms.forEach((part, index) => mapped.push({ id: `generated-storage-${index}`, name: part.name || '储藏间', kind: 'fixture', color: 'hsl(161 32% 78%)', ...toMm(part), movable: true, unconfirmed: true }))
  plan.fixtures.forEach((part, index) => mapped.push({ id: `generated-fixture-${index}`, name: part.name || '功能模块', kind: 'fixture', ...toMm(part), movable: true }))
  return mapped
}

function restoreDraft() {
  try {
    const generated = sessionStorage.getItem(GENERATED_KEY)
    if (generated) {
      const data = JSON.parse(generated) as { plan: BoothPlan; width: number; depth: number; height: number }
      openGeneratedPlan(data.plan, data.width, data.depth, data.height)
      sessionStorage.removeItem(GENERATED_KEY)
      return
    }
    const saved = localStorage.getItem(FS62_LAYOUT_DRAFT)
    if (saved) {
      const data = JSON.parse(saved) as { draftId?: string; config?: Partial<typeof config>; entities?: LayoutEntity[]; entrance?: GeneratedLayoutDraft['entrance']; summary?: string; checks?: string[]; brief?: LayoutBrief }
      draftId.value = data.draftId ?? 'default'
      Object.assign(config, data.config)
      entities.value = data.entities ? data.entities.flatMap(entity => {
        if (entity.kind !== 'column' || entity.width !== 62 || entity.depth !== 992 || !/^(left|right)-column$/.test(entity.id)) return [entity]
        const side = entity.id.split('-')[0]
        return templateEntities(config).filter(item => item.id === `${side}-wall` || item.id === entity.id)
      }) : templateEntities(config)
      entrance.value = data.entrance ?? 'bottom'; summary.value = data.summary ?? ''; checks.value = data.checks ?? []
      if (data.brief) brief.value = data.brief
      return
    }
    const handoff = sessionStorage.getItem(FS62_LAYOUT_HANDOFF)
    if (handoff) {
      const data = JSON.parse(handoff) as { config?: TemplateLayout; entities?: LayoutEntity[] } & Partial<TemplateLayout>
      Object.assign(config, data.config ?? data)
      entities.value = data.entities ?? templateEntities(config)
      return
    }
  } catch { /* use clean template */ }
  const width = Number(route.query.width)
  const depth = Number(route.query.depth)
  if ([3, 4, 5, 6].includes(width)) config.width = width
  if ([3, 4].includes(depth)) config.depth = depth
  entities.value = templateEntities(config)
}

function selectEntity(id: string) {
  selectedId.value = id
  selectedArch.value = null
}
function selectArch(payload: { wallId: string; index: number }) {
  selectedId.value = payload.wallId
  selectedArch.value = payload
}
function updateArch(payload: { wallId: string; index: number; patch: Partial<LayoutArch> }) {
  const wall = entities.value.find(entity => entity.id === payload.wallId && entity.kind === 'wall')
  if (!wall?.arches?.[payload.index]) return
  wall.arches = wall.arches.map((item, index) => index === payload.index ? { ...item, ...payload.patch } : item)
}
function addTopArch(wallId: string, arch: LayoutArch) {
  const wall = entities.value.find(entity => entity.id === wallId && entity.kind === 'wall')
  if (!wall) return
  wall.arches = [...(wall.arches ?? []), arch]
  selectArch({ wallId: wall.id, index: wall.arches.length - 1 })
}
function updateEntity({ id, x, y }: { id: string; x: number; y: number }) {
  if (selectedId.value === id) updateSelected({ x, y })
}
function resizeWall(payload: { id: string; x: number; y: number; width: number; depth: number }) {
  if (selectedId.value === payload.id) updateSelected(payload)
}
function updateSelected(patch: Partial<LayoutEntity>) {
  if (!selectedId.value) return
  const entity = entities.value.find(item => item.id === selectedId.value)
  if (!entity) return
  if (patch.width !== undefined && patch.width <= 0 || patch.depth !== undefined && patch.depth <= 0) return
  if (patch.arches && patch.arches.length !== entity.arches?.length) selectedArch.value = null
  Object.assign(entity, patch)
}
function removeSelected() {
  if (!selectedId.value) return
  if (selectedArch.value && selected.value?.arches) {
    updateSelected({ arches: selected.value.arches.filter((_, index) => index !== selectedArch.value?.index) })
    return
  }
  entities.value = entities.value.filter(entity => entity.id !== selectedId.value)
  selectedId.value = null
  selectedArch.value = null
}
function deleteSelectedByKeyboard(event: KeyboardEvent) {
  if ((event.key !== 'Delete' && event.key !== 'Backspace') || event.altKey || event.ctrlKey || event.metaKey) return
  const target = event.target
  if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
  if (!selectedId.value) return
  event.preventDefault()
  removeSelected()
}
function addEntity(kind: LayoutEntityKind, options: { name: string; depth?: number; height?: number; bare?: boolean; angle?: number; fixtureKind?: LayoutEntity['fixtureKind'] }) {
  const width = config.width * 1000
  const depth = config.depth * 1000
  const wallThickness = options.depth ?? 62
  const entity: LayoutEntity = {
    ...options, id: crypto.randomUUID(), kind,
    x: Math.max(0, width / 2 - (options.angle === 90 ? wallThickness / 2 : 496)), y: Math.max(0, depth / 2 - (options.angle === 90 ? 496 : wallThickness / 2)),
    width: kind === 'column' ? 62 : kind === 'fixture' ? 1200 : options.angle === 90 ? wallThickness : 992,
    depth: kind === 'wall' && options.angle === 90 ? 992 : options.depth ?? (kind === 'fixture' ? 560 : 62),
    movable: true, angle: options.angle ?? 0,
  }
  entities.value.push(entity); selectEntity(entity.id)
}
function persistDraft() {
  localStorage.setItem(FS62_LAYOUT_DRAFT, JSON.stringify({ draftId: draftId.value, config: { ...config }, entities: entities.value, entrance: entrance.value, summary: summary.value, checks: checks.value, brief: brief.value }))
}
function openGeneratedPlan(plan: BoothPlan, width: number, depth: number, height: number) {
  draftId.value = crypto.randomUUID()
  checks.value = [...plan.checks]
  entities.value = fromGeneratedPlan(plan, width, depth, height)
  summary.value = plan.summary; entrance.value = plan.entrance
}
function receiveConfig(key: 'width' | 'depth' | 'height', value: number) {
  if (value <= 0) return
  config[key] = value
  if (key === 'height') return
  const defaults = new Map(templateEntities(config).map(entity => [entity.id, entity]))
  entities.value = entities.value.map(entity => {
    const replacement = defaults.get(entity.id)
    return !entity.movable && replacement ? { ...replacement, arches: entity.arches } : entity
  })
}
function receiveStations(value: number) {
  const templateIds = new Set(templateEntities(config).filter(entity => entity.id.startsWith('display-')).map(entity => entity.id))
  config.stations = value
  entities.value = [...entities.value.filter(entity => !templateIds.has(entity.id)), ...templateEntities(config).filter(entity => entity.id.startsWith('display-'))]
  if (selectedId.value && templateIds.has(selectedId.value)) selectedId.value = null
}

watch(() => config.wings, () => {
  if (!ready.value) return
  const sideIds = /^(left|right)-(wall|column)$/
  entities.value = [...entities.value.filter(entity => !sideIds.test(entity.id)), ...templateEntities(config).filter(entity => sideIds.test(entity.id))]
  selectedId.value = null
  selectedArch.value = null
})
onMounted(async () => {
  window.addEventListener('keydown', deleteSelectedByKeyboard)
  listFs62FixtureModels().then(models => {
    fixtureModels.value = models
    fixtureModelsState.value = 'ready'
  }).catch(() => {
    fixtureModelsState.value = 'unavailable'
  })
  restoreDraft()
  try { sessionStorage.removeItem(FS62_LAYOUT_HANDOFF) } catch { /* browser storage unavailable */ }
  await nextTick()
  ready.value = true
})
onBeforeUnmount(() => window.removeEventListener('keydown', deleteSelectedByKeyboard))
</script>

<template>
  <MainLayout>
    <main id="main-content" class="fs62-layout-page">
      <header class="fs62-layout-head">
        <div>
          <RouterLink class="fs62-layout-back" :to="{ path: '/ai-workbench/fs62/workbench', query: { view: 'visual' } }" @click="persistDraft(); persistLayoutHandoff()"><ArrowLeft class="size-4" /> 返回方案设计</RouterLink>
          <div class="fs62-layout-crumb">FS62 Studio <span>/</span> 方案设计 <span>/</span> 平面布局</div>
          <h1>平面布局</h1>
          <p>调整墙体、展具与入口位置，确认展台的真实落地尺寸。</p>
        </div>
        <div class="fs62-layout-actions">
          <Button variant="outline" size="sm" :disabled="saving" @click="save(persistDraft)"><Save class="size-4" /> {{ saving ? '保存中…' : saved ? `已保存 · v${saved.revision}` : '保存方案' }}</Button>
        </div>
      </header>

      <p v-if="saveError" class="mb-3 text-right text-sm text-destructive" role="alert">{{ saveError }}</p>
      <section class="fs62-layout-routes" aria-label="设计步骤">
        <button type="button" :class="{ active: activeModule === 'orbit' }" :aria-pressed="activeModule === 'orbit'" @click="showWorkbenchView('orbit')"><span>360° 查看</span><small>空间效果</small></button>
        <button type="button" :class="{ active: activeModule === 'visual' }" :aria-pressed="activeModule === 'visual'" @click="showWorkbenchView('visual')"><span>效果图</span><small>三视角预览</small></button>
        <button type="button" :class="{ active: view === 'plan' }" :aria-pressed="view === 'plan'" @click="showView('plan')"><span>平面布局</span><small>墙体与展具</small></button>
        <button type="button" :class="{ active: activeModule === 'art' }" :aria-pressed="activeModule === 'art'" @click="showWorkbenchView('art')"><span>画面稿</span><small>逐面编辑</small></button>
        <button type="button" :class="{ active: activeModule === 'framework' }" :aria-pressed="activeModule === 'framework'" @click="showWorkbenchView('framework')"><span>框架图</span><small>结构检查</small></button>
        <button type="button" :class="{ active: view === 'bom' }" :aria-pressed="view === 'bom'" @click="showView('bom')"><span>方案清单</span><small>物料导出</small></button>
      </section>

        <div class="fs62-layout-workspace">
        <section class="fs62-layout-preview">
           <header class="fs62-layout-panel-head"><h2>方案预览</h2><span>{{ view === 'bom' ? '方案清单' : '点击构件查看属性 · 可拖动顶部造型' }}</span></header>
          <Fs62BomPanel v-if="view === 'bom'" :result="result" :error="previewError" :export-error="exportError" :downloading="downloading" :revision="saved?.revision" @retry="retry" @download="download" />
          <div v-else class="fs62-layout-board">
              <Fs62PlanCanvas :width-mm="config.width * 1000" :depth-mm="config.depth * 1000" :entities="entities" :selected-id="selectedId" :selected-arch="selectedArch" :entrance="entrance" :zoom="zoom" @select="selectEntity" @select-arch="selectArch" @update-arch="updateArch" @move="updateEntity" @resize-wall="resizeWall" />
          </div>
          <div class="fs62-layout-toolbar"><span>{{ infoLine }}</span><span class="fs62-layout-toolbar-actions"><button v-if="view === 'plan'" type="button" class="fs62-bom-link" @click="showView('bom')">查看方案清单</button><span v-if="view === 'plan'" class="fs62-layout-zoom"><button type="button" aria-label="缩小" @click="zoom = Math.max(.8, zoom - .1)"><ZoomOut class="size-4" /></button><b>{{ Math.round(zoom * 100) }}%</b><button type="button" aria-label="放大" @click="zoom = Math.min(1.3, zoom + .1)"><ZoomIn class="size-4" /></button></span></span></div>
          <footer v-if="view === 'plan'" class="fs62-layout-foot"><span>布局编辑器</span><span>拖动展具调整位置 · 点击墙体或立柱查看接头</span><span>撤销</span></footer>
        </section>

        <Fs62LayoutControls
          :width="config.width" :depth="config.depth" :height="config.height" :wings="config.wings" :stations="config.stations"
           :entities="entities" :selected="selected" :selected-arch-index="selectedArch?.index" :checks="checks" :summary="summary" :active-tab="activeTab" :height-mm="result?.heightMm" v-model:brief="brief"
          :fixture-models="fixtureModels" :fixture-models-state="fixtureModelsState"
          @update:width="receiveConfig('width', $event)" @update:depth="receiveConfig('depth', $event)" @update:height="config.height = $event"
          @update:wings="config.wings = $event" @update:stations="receiveStations($event)" @update:active-tab="setActiveTab($event)"
          @add="addEntity" @add-top-arch="addTopArch" @select="selectEntity" @update-selected="updateSelected" @remove-selected="removeSelected" @generate-render="generateRender"
        />
      </div>

    </main>
  </MainLayout>
</template>

<style scoped>
.fs62-layout-page { display: flex; width: min(100% - 2rem, 1320px); min-height: 0; flex: 1; flex-direction: column; margin: 0 auto; padding: 1.3rem 0 1.5rem; }
.fs62-layout-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 1rem; margin: .4rem 0 1rem; }
.fs62-layout-back { display: inline-flex; align-items: center; gap: .35rem; color: hsl(var(--muted-foreground)); font-size: .75rem; text-decoration: none; }
.fs62-layout-back:hover { color: hsl(var(--foreground)); }
.fs62-layout-crumb { margin-top: .45rem; color: hsl(var(--muted-foreground)); font-size: .7rem; }
.fs62-layout-crumb span { margin: 0 .4rem; opacity: .55; }
.fs62-layout-head h1 { margin: .25rem 0 0; font-size: clamp(1.8rem, 3vw, 2.5rem); font-weight: 700; letter-spacing: -.055em; }
.fs62-layout-head p { margin: .3rem 0 0; color: hsl(var(--muted-foreground)); font-size: .8rem; }
.fs62-layout-actions { display: flex; gap: .5rem; }
.fs62-layout-routes { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: .5rem; margin-bottom: .75rem; }
.fs62-layout-routes button { display: grid; gap: .2rem; padding: .65rem .7rem; border: 1px solid hsl(var(--border)); border-radius: .55rem; background: hsl(var(--card)); text-align: left; }
.fs62-layout-routes button:hover { border-color: hsl(var(--muted-foreground) / .55); background: hsl(var(--muted) / .45); }
.fs62-layout-routes button.active { border-color: hsl(var(--warning)); background: hsl(var(--warning) / .07); }
.fs62-layout-routes button:focus-visible { outline: 2px solid hsl(var(--ring)); outline-offset: 2px; }
.fs62-layout-routes span { color: hsl(var(--foreground)); font-size: .78rem; font-weight: 700; }
.fs62-layout-routes small { color: hsl(var(--muted-foreground)); font-size: .65rem; }
.fs62-layout-workspace { display: grid; min-height: 0; flex: 1; grid-template-columns: minmax(0, 1.7fr) minmax(350px, .88fr); gap: .8rem; align-items: stretch; overflow: hidden; }
.fs62-layout-preview { display: flex; min-width: 0; flex-direction: column; overflow: hidden; border: 1px solid hsl(var(--border)); border-radius: .75rem; background: hsl(var(--card)); align-self: start; height: min(640px, calc(100vh - 350px)); }
.fs62-layout-panel-head { display: flex; align-items: center; justify-content: space-between; gap: .7rem; min-height: 3.2rem; padding: 0 1rem; border-bottom: 1px solid hsl(var(--border)); }
.fs62-layout-panel-head h2 { margin: 0; font-size: 1rem; }
.fs62-layout-panel-head span { color: hsl(var(--muted-foreground)); font-size: .7rem; }
.fs62-layout-board { min-height: 360px; flex: 1; background: hsl(var(--muted) / .18); }
.fs62-layout-toolbar,.fs62-layout-foot { display: flex; align-items: center; justify-content: space-between; gap: .8rem; min-height: 2.5rem; padding: 0 .8rem; border-top: 1px solid hsl(var(--border)); color: hsl(var(--muted-foreground)); font-size: .7rem; }
.fs62-layout-toolbar-actions { display: inline-flex; align-items: center; gap: .8rem; }
.fs62-bom-link { color: hsl(var(--muted-foreground)); font-size: .7rem; }
.fs62-bom-link:hover { color: hsl(var(--foreground)); }
.fs62-layout-zoom { display: inline-flex; align-items: center; gap: .45rem; }
.fs62-layout-zoom button { display: grid; place-items: center; color: hsl(var(--muted-foreground)); }
.fs62-layout-zoom b { min-width: 2.6rem; color: hsl(var(--foreground)); text-align: center; }
.fs62-layout-foot { justify-content: space-between; color: hsl(var(--muted-foreground)); }
@media (max-width: 1050px) { .fs62-layout-workspace { grid-template-columns: minmax(0, 1.35fr) minmax(320px, .9fr); } .fs62-layout-routes { grid-template-columns: repeat(3, 1fr); } }
@media (max-width: 800px) { .fs62-layout-head { align-items: flex-start; flex-direction: column; } .fs62-layout-workspace { grid-template-columns: 1fr; } .fs62-layout-board { min-height: 460px; } }
@media (max-width: 520px) { .fs62-layout-page { width: min(100% - 1rem, 1320px); } .fs62-layout-routes { grid-template-columns: repeat(2, 1fr); } .fs62-layout-panel-head { align-items: flex-start; flex-direction: column; justify-content: center; } .fs62-layout-board { min-height: 360px; } .fs62-layout-toolbar,.fs62-layout-foot { align-items: flex-start; flex-direction: column; justify-content: center; padding-block: .55rem; } }
</style>
