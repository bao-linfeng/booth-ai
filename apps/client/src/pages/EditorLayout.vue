<script setup lang="ts">
import { FRAME_WIDTH_MM, FRAME_THICKNESS_MM, templateEntities, inwardArchSide } from '@/features/design/product-system'
import { computed, nextTick, toRefs, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ZoomIn, ZoomOut } from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import { editorQuery } from '@/router/editor'
import MainLayout from '@/layouts/MainLayout.vue'
import DesignEditorHeader, { type ViewTab } from '@/features/design/DesignEditorHeader.vue'
import type { BoothPlan } from '@/services/api/design/layouts'
import DesignBomPanel from '@/features/design/DesignBomPanel.vue'
import DesignPlanCanvas from '@/features/design/DesignPlanCanvas.vue'
import DesignLayoutControls from '@/features/design/DesignLayoutControls.vue'
import { useAuthStore } from '@/stores/auth'
import { generatedPlanKey, useDesign } from '@/features/design/design'
import { useDesignBom } from '@/features/design/useDesignBom'
import type { LayoutArch, LayoutEntity, LayoutEntityKind } from '@/features/design/types'
import { listDesignFixtures, type DesignFixture } from '@/services/api/design/fixtures'

const route = useRoute()
const router = useRouter()

const { session, cache: persistDraft, sync } = useDesign()
const GENERATED_KEY = generatedPlanKey(useAuthStore().currentUser?.id, session.id)
const { config } = session.draft
const { entities, entrance, checks, summary, brief } = toRefs(session.draft)
const selectedId = ref<string | null>(null)
const selectedArch = ref<{ wallId: string; index: number } | null>(null)
const activeTab = ref<'layout' | 'art'>('layout')

const fixtureModels = ref<DesignFixture[]>([])
const fixtureModelsState = ref<'loading' | 'ready' | 'unavailable'>('loading')
const zoom = ref(1)
const view = computed(() => route.query.layoutView === 'bom' ? 'bom' : 'plan')
function switchView(value: ViewTab) {
  if (value === 'plan' || value === 'bom') showView(value)
  else showWorkbenchView(value)
}
function showView(value: 'plan' | 'bom') {
  activeTab.value = 'layout'
  const query = editorQuery(route.query, value === 'plan' ? 'layout' : 'bom')
  void router.replace({ query: value === 'bom' ? { ...query, layoutView: 'bom' } : query })
}
function showWorkbenchView(value: 'orbit' | 'visual' | 'art' | 'framework') {
  persistDraft()
  void router.push({ query: editorQuery(route.query, value) })
}

function generateRender() {
  persistDraft()
  void router.push({ query: { ...editorQuery(route.query, 'visual'), generate: '1' } })
}
function setActiveTab(value: 'layout' | 'art') {
  activeTab.value = value
  if (value === 'art') showWorkbenchView('art')
}

const selected = computed(() => entities.value.find(entity => entity.id === selectedId.value) ?? null)
const ready = ref(false)
const { result, previewError, saveError, saveSuccess, exportError, saving, downloading, saved, retry, save, download } = useDesignBom(() => ready.value && view.value === 'bom')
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
    if (route.query.generated !== '1') return
    const generated = sessionStorage.getItem(GENERATED_KEY)
    if (generated) {
      const data = JSON.parse(generated) as { conceptJobId?: string; plan: BoothPlan; width: number; depth: number; height: number }
      openGeneratedPlan(data.plan, data.width, data.depth, data.height)
      session.conceptJobId = data.conceptJobId
      sessionStorage.removeItem(GENERATED_KEY)
      void router.replace({ query: editorQuery(route.query, 'layout') })
      void sync().catch(() => {})
      return
    }
  } catch { /* use the existing design */ }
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
const lastRotation = ref<LayoutEntity | null>(null)
function applyRotation(next: LayoutEntity) {
  if (selected.value?.id !== next.id) return
  const before = { ...selected.value }
  updateSelected(next)
  lastRotation.value = before
}
function undoRotation() {
  const before = lastRotation.value
  if (!before) return
  const entity = entities.value.find(item => item.id === before.id)
  if (entity) Object.assign(entity, before, { angle: before.angle })
  lastRotation.value = null
}
watch(entities, () => { lastRotation.value = null }, { deep: true, flush: 'sync' })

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
  const wallThickness = options.depth ?? FRAME_THICKNESS_MM
  const entity: LayoutEntity = {
    ...options, id: crypto.randomUUID(), kind,
    x: Math.max(0, width / 2 - (options.angle === 90 ? wallThickness / 2 : FRAME_WIDTH_MM / 2)), y: Math.max(0, depth / 2 - (options.angle === 90 ? FRAME_WIDTH_MM / 2 : wallThickness / 2)),
    width: kind === 'column' ? FRAME_THICKNESS_MM : kind === 'fixture' ? 1200 : options.angle === 90 ? wallThickness : FRAME_WIDTH_MM,
    depth: kind === 'wall' && options.angle === 90 ? FRAME_WIDTH_MM : options.depth ?? (kind === 'fixture' ? 560 : FRAME_THICKNESS_MM),
    movable: true, angle: options.angle ?? 0,
  }
  entities.value.push(entity); selectEntity(entity.id)
}
function openGeneratedPlan(plan: BoothPlan, width: number, depth: number, height: number) {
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
  listDesignFixtures().then(models => {
    fixtureModels.value = models
    fixtureModelsState.value = 'ready'
  }).catch(() => {
    fixtureModelsState.value = 'unavailable'
  })
  restoreDraft()
  await nextTick()
  ready.value = true
})
onBeforeUnmount(() => window.removeEventListener('keydown', deleteSelectedByKeyboard))
</script>

<template>
  <MainLayout>
    <main id="main-content" class="design-layout-page">
      <DesignEditorHeader :active="view" :saving="saving" :save-success="saveSuccess" :revision="saved?.revision" @select="switchView" @save="save(persistDraft)" />
      <p v-if="saveError" class="mb-3 text-right text-sm text-destructive" role="alert">{{ saveError }}</p>
      <div class="design-layout-workspace">
        <section class="design-layout-preview">
           <header class="design-layout-panel-head"><h2>方案预览</h2><span>{{ view === 'bom' ? '物料清单' : '点击构件查看属性 · 可拖动顶部造型' }}</span></header>
          <DesignBomPanel v-if="view === 'bom'" :result="result" :error="previewError" :export-error="exportError" :downloading="downloading" :revision="saved?.revision" @retry="retry" @download="download" />
          <div v-else class="design-layout-board">
              <DesignPlanCanvas :width-mm="config.width * 1000" :depth-mm="config.depth * 1000" :entities="entities" :selected-id="selectedId" :selected-arch="selectedArch" :entrance="entrance" :zoom="zoom" @select="selectEntity" @select-arch="selectArch" @update-arch="updateArch" @move="updateEntity" @resize-wall="resizeWall" @rotate="applyRotation" />
          </div>
          <div class="design-layout-toolbar"><span>{{ infoLine }}</span><span class="design-layout-toolbar-actions"><button v-if="view === 'plan'" type="button" class="design-bom-link" @click="showView('bom')">查看物料清单</button><span v-if="view === 'plan'" class="design-layout-zoom"><button type="button" aria-label="缩小" @click="zoom = Math.max(.8, zoom - .1)"><ZoomOut class="size-4" /></button><b>{{ Math.round(zoom * 100) }}%</b><button type="button" aria-label="放大" @click="zoom = Math.min(1.3, zoom + .1)"><ZoomIn class="size-4" /></button></span></span></div>
          <footer v-if="view === 'plan'" class="design-layout-foot"><span>布局编辑器</span><span>拖动展具调整位置 · 点击墙体或立柱查看接头</span><button type="button" :disabled="!lastRotation" @click="undoRotation">撤销旋转</button></footer>
        </section>

        <DesignLayoutControls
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
.design-layout-page { display: flex; width: min(100% - 2rem, 1320px); min-height: 0; flex: 1; flex-direction: column; margin: 0 auto; padding: 1.3rem 0 1.5rem; }
.design-layout-workspace { display: grid; min-height: 0; flex: 1; grid-template-columns: minmax(0, 1.7fr) minmax(350px, .88fr); gap: .8rem; align-items: stretch; overflow: hidden; }
.design-layout-preview { display: flex; min-width: 0; flex-direction: column; overflow: hidden; border: 1px solid hsl(var(--border)); border-radius: .75rem; background: hsl(var(--card)); align-self: start; height: min(640px, calc(100vh - 350px)); }
.design-layout-panel-head { display: flex; align-items: center; justify-content: space-between; gap: .7rem; min-height: 3.2rem; padding: 0 1rem; border-bottom: 1px solid hsl(var(--border)); }
.design-layout-panel-head h2 { margin: 0; font-size: 1rem; }
.design-layout-panel-head span { color: hsl(var(--muted-foreground)); font-size: .7rem; }
.design-layout-board { min-height: 360px; flex: 1; background: hsl(var(--muted) / .18); }
.design-layout-toolbar,.design-layout-foot { display: flex; align-items: center; justify-content: space-between; gap: .8rem; min-height: 2.5rem; padding: 0 .8rem; border-top: 1px solid hsl(var(--border)); background: hsl(var(--toolbar, var(--card))); color: hsl(var(--muted-foreground)); font-size: .7rem; }
.design-layout-toolbar-actions { display: inline-flex; align-items: center; gap: .8rem; }
.design-bom-link { color: hsl(var(--muted-foreground)); font-size: .7rem; }
.design-bom-link:hover { color: hsl(var(--foreground)); }
.design-layout-zoom { display: inline-flex; align-items: center; gap: .45rem; }
.design-layout-zoom button { display: grid; place-items: center; color: hsl(var(--muted-foreground)); }
.design-layout-zoom b { min-width: 2.6rem; color: hsl(var(--foreground)); text-align: center; }
.design-layout-foot { justify-content: space-between; color: hsl(var(--muted-foreground)); }
@media (max-width: 1050px) { .design-layout-workspace { grid-template-columns: minmax(0, 1.35fr) minmax(320px, .9fr); } }
@media (max-width: 800px) { .design-layout-workspace { grid-template-columns: 1fr; } .design-layout-board { min-height: 460px; } }
@media (max-width: 520px) { .design-layout-page { width: min(100% - 1rem, 1320px); } .design-layout-panel-head { align-items: flex-start; flex-direction: column; justify-content: center; } .design-layout-board { min-height: 360px; } .design-layout-toolbar,.design-layout-foot { align-items: flex-start; flex-direction: column; justify-content: center; padding-block: .55rem; } }
</style>
