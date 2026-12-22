<script setup lang="ts">
import DesignLayoutChecks from '@/features/design/DesignLayoutChecks.vue'
import { useLayoutEditing, overHeightFixtures, placementError, type AddOptions } from '@/features/design/useLayoutEditing'
import { inwardArchSide } from '@/features/design/product-system'
import { computed, nextTick, toRefs, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ZoomIn, ZoomOut, Undo2, Redo2, Maximize, Minimize, MousePointer2, Hand, Grid3X3, Magnet, Ruler, Scan, PanelRight } from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import { editorQuery } from '@/router/editor'
import MainLayout from '@/layouts/MainLayout.vue'
import DesignEditorHeader, { type ViewTab } from '@/features/design/DesignEditorHeader.vue'
import type { BoothPlan } from '@/services/api/design/layouts'
import DesignBomPanel from '@/features/design/DesignBomPanel.vue'
import DesignPlanCanvas from '@/features/design/DesignPlanCanvas.vue'
import DesignPreviewPanel from '@/features/design/DesignPreviewPanel.vue'
import DesignLayoutControls from '@/features/design/DesignLayoutControls.vue'
import { useAuthStore } from '@/stores/auth'
import { generatedPlanKey, useDesign } from '@/features/design/design'
import { useDesignBom } from '@/features/design/useDesignBom'
import type { LayoutArch, LayoutEntity, LayoutEntityKind } from '@/features/design/types'
import { listDesignFixtures, type DesignFixture } from '@/services/api/design/fixtures'

const route = useRoute()
const router = useRouter()

const { session, cache: persistDraft, sync, history } = useDesign()
const GENERATED_KEY = generatedPlanKey(useAuthStore().currentUser?.id, session.id)
const { config } = session.draft
const { entities: committed, entrance, checks, summary, brief } = toRefs(session.draft)
const preview = ref<LayoutEntity[] | null>(null)
const entities = computed({
  get: () => preview.value ?? committed.value,
  set: items => { committed.value = items },
})
const { canUndo, canRedo } = history
const selectedId = ref<string | null>(null)
const selectedArch = ref<{ wallId: string; index: number } | null>(null)

const fixtureModels = ref<DesignFixture[]>([])
const fixtureModelsState = ref<'loading' | 'ready' | 'unavailable'>('loading')
const zoom = ref(1)
const view = computed(() => route.query.layoutView === 'bom' ? 'bom' : 'plan')
function switchView(value: ViewTab) {
  if (value === 'plan' || value === 'bom') showView(value)
  else showWorkbenchView(value)
}
function showView(value: 'plan' | 'bom') {
  fullscreen.value = false
  collapsed.value = false
  const query = editorQuery(route.query, value === 'plan' ? 'layout' : 'bom')
  void router.replace({ query: value === 'bom' ? { ...query, layoutView: 'bom' } : query })
}
function showWorkbenchView(value: 'orbit' | 'visual' | 'art' | 'framework') {
  if (value === 'art' && overHeightFixtures(entities.value, fixtureModels.value, config.height).length) return
  persistDraft()
  void router.push({ query: editorQuery(route.query, value) })
}

const { selected, editError, selectEntity: select, addEntity, changeConfig, duplicate, toggleLock, rotateStep, makeEntity, place, updateSelected: applyEdit } = useLayoutEditing(config, entities, selectedId)
watch(selectedId, () => { selectedArch.value = null }, { flush: 'sync' })
const ready = ref(false)
const { result, previewError, saveError, saveSuccess, exportError, saving, downloading, saved, retry, save, download } = useDesignBom(() => ready.value && view.value === 'bom', () => fixtureModels.value)
const infoLine = computed(() => {
  const size = `${Math.round(config.width * 1000)} × ${Math.round(config.depth * 1000)} mm`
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

const controls = ref<InstanceType<typeof DesignLayoutControls>>()
function inspectEntity(id: string) {
  selectEntity(id)
  controls.value?.inspect()
}
function deselect() {
  select(null)
  controls.value?.leaveProperties()
}
function selectEntity(id: string) {
  select(id)
  selectedArch.value = null
}
function selectArch(payload: { wallId: string; index: number }) {
  selectedId.value = payload.wallId
  selectedArch.value = payload
  controls.value?.inspect()
}
function updateArch(payload: { wallId: string; index: number; patch: Partial<LayoutArch> }) {
  const wall = entities.value.find(entity => entity.id === payload.wallId && entity.kind === 'wall')
  if (wall?.locked || !wall?.arches?.[payload.index]) return
  wall.arches = wall.arches.map((item, index) => index === payload.index ? { ...item, ...payload.patch } : item)
}
function addTopArch(wallId: string, arch: LayoutArch) {
  const wall = entities.value.find(entity => entity.id === wallId && entity.kind === 'wall')
  if (!wall || wall.locked) return
  wall.arches = [...(wall.arches ?? []), arch]
  selectArch({ wallId: wall.id, index: wall.arches.length - 1 })
}
const canvas = ref<InstanceType<typeof DesignPlanCanvas>>()
const pan = ref({ x: 0, y: 0 })
const fullscreen = ref(false)
const collapsed = ref(false)
const panMode = ref(false)
const space = ref(false)
const snap = ref(true)
const grid = ref(true)
const dimensions = ref(true)
const dragged = ref<{ kind: LayoutEntityKind; options: AddOptions } | null>(null)
const dropPreview = ref<LayoutEntity | null>(null)
const dropInvalid = computed(() => !!dropPreview.value && !!placementError(dropPreview.value, entities.value, config.width * 1000, config.depth * 1000))
function dragOver(event: DragEvent) {
  if (!dragged.value) return
  event.preventDefault()
  const point = canvas.value?.clientToMm(event.clientX, event.clientY)
  dropPreview.value = point ? makeEntity(dragged.value.kind, dragged.value.options, point) : null
}
function drop(event: DragEvent) {
  dragOver(event)
  if (dragged.value && dropPreview.value) place(dropPreview.value, true)
  dragged.value = dropPreview.value = null
}
function resetView() {
  zoom.value = 1
  pan.value = { x: 0, y: 0 }
}
function restore(redo = false) {
  if (preview.value) return
  if (redo) history.redo()
  else history.undo()
  if (!selected.value) select(null)
  selectedArch.value = null
  editError.value = ''
}
let pointer: number | undefined
function startGesture(event: PointerEvent) {
  if (pointer !== undefined || event.button !== 0 || panMode.value || space.value) return
  pointer = event.pointerId
  // The SVG and properties share a temporary copy. No draft writes during a drag.
  preview.value = entities.value.map(item => ({ ...item }))
}
function finishGesture(event?: PointerEvent) {
  if (event && event.pointerId !== pointer) return
  if (preview.value && event?.type === 'pointerup' && JSON.stringify(preview.value) !== JSON.stringify(committed.value)) {
    committed.value = preview.value
  }
  pointer = undefined
  preview.value = null
}
function applyRotation(next: LayoutEntity) {
  if (selected.value?.id === next.id) applyEdit(next)
}
function updateEntity({ id, x, y }: { id: string; x: number; y: number }) {
  if (selectedId.value === id) updateSelected({ x, y })
}
function resizeWall(payload: { id: string; x: number; y: number; width: number; depth: number }) {
  if (selectedId.value === payload.id) updateSelected(payload)
}
function updateSelected(patch: Partial<LayoutEntity>) {
  const count = selected.value?.arches?.length
  if (applyEdit(patch) && patch.arches && patch.arches.length !== count) selectedArch.value = null
}
function removeSelected() {
  if (!selectedId.value || selected.value?.locked) return
  if (selectedArch.value && selected.value?.arches) {
    updateSelected({ arches: selected.value.arches.filter((_, index) => index !== selectedArch.value?.index) })
    return
  }
  entities.value = entities.value.filter(entity => entity.id !== selectedId.value)
  select(null)
  selectedArch.value = null
}
function keyboard(event: KeyboardEvent) {
  if (view.value !== 'plan' || event.defaultPrevented || event.altKey || event.isComposing) return
  const target = event.target
  if (target instanceof Element && target.closest('input, textarea, select, [contenteditable=true], [role=combobox], [role=dialog], [role=listbox]')) return
  const key = event.key.toLowerCase()
  if (key === 'escape') {
    if (fullscreen.value) fullscreen.value = false
    else select(null)
  } else if (preview.value) return
  else if (event.metaKey || event.ctrlKey) {
    if (key === 'z') restore(event.shiftKey)
    else if (key === 'y') restore(true)
    else if (key === 'd' && selected.value) duplicate()
    else return
  } else if (key === ' ' && !(target instanceof Element && target.closest('button,a'))) space.value = true
  else if ((key === 'delete' || key === 'backspace') && selected.value) removeSelected()
  else return
  event.preventDefault()
}
function releaseSpace(event: KeyboardEvent) {
  if (event.key === ' ') space.value = false
}
function blur() {
  space.value = false
  finishGesture()
}
function openGeneratedPlan(plan: BoothPlan, width: number, depth: number, height: number) {
  checks.value = [...plan.checks]
  entities.value = fromGeneratedPlan(plan, width, depth, height)
  history.reset()
  summary.value = plan.summary; entrance.value = plan.entrance
}
onMounted(async () => {
  window.addEventListener('keydown', keyboard)
  window.addEventListener('keyup', releaseSpace)
  window.addEventListener('blur', blur)
  window.addEventListener('pointerup', finishGesture)
  window.addEventListener('pointercancel', finishGesture)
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
onBeforeUnmount(() => {
  window.removeEventListener('keydown', keyboard)
  window.removeEventListener('keyup', releaseSpace)
  window.removeEventListener('blur', blur)
  window.removeEventListener('pointerup', finishGesture)
  window.removeEventListener('pointercancel', finishGesture)
})
</script>

<template>
  <MainLayout>
    <main id="main-content" class="design-layout-page editor-page">
      <DesignEditorHeader :active="view" :saving="saving" :save-success="saveSuccess" :revision="saved?.revision" @select="switchView" @save="save(persistDraft)" />
      <p v-if="saveError" class="mb-3 text-right text-sm text-destructive" role="alert">{{ saveError }}</p>
      <div class="design-layout-workspace editor-workspace" :class="{ 'is-fullscreen': fullscreen, 'is-single': collapsed || view === 'bom', 'is-collapsed': collapsed }">
        <DesignBomPanel
          v-if="view === 'bom'" :width="config.width" :depth="config.depth"
          :result="result" :error="previewError" :export-error="exportError"
          :downloading="downloading" :revision="saved?.revision" @retry="retry" @download="download"
        />
        <DesignPreviewPanel v-else class="design-layout-preview">
          <template #tools>
            <div class="plan-tools" role="toolbar" aria-label="画布工具">
              <button title="撤销 (Ctrl+Z)" aria-label="撤销" :disabled="!canUndo" @click="restore()"><Undo2 /></button>
              <button title="重做 (Ctrl+Shift+Z)" aria-label="重做" :disabled="!canRedo" @click="restore(true)"><Redo2 /></button>
              <button title="选择" aria-label="选择" :aria-pressed="!panMode && !space" @click="panMode = false"><MousePointer2 /></button>
              <button title="平移 (空格)" aria-label="平移" :aria-pressed="panMode || space" @click="panMode = true"><Hand /></button>
              <button title="网格" aria-label="网格" :aria-pressed="grid" @click="grid = !grid"><Grid3X3 /></button>
              <button title="吸附" aria-label="吸附" :aria-pressed="snap" @click="snap = !snap"><Magnet /></button>
              <button title="尺寸" aria-label="尺寸" :aria-pressed="dimensions" @click="dimensions = !dimensions"><Ruler /></button>
              <button v-if="!fullscreen" :aria-pressed="!collapsed" title="切换属性面板" aria-label="切换属性面板" @click="collapsed = !collapsed"><PanelRight /></button>
              <button :title="fullscreen ? '退出全屏' : '全屏'" :aria-label="fullscreen ? '退出全屏' : '全屏'" @click="fullscreen = !fullscreen"><Minimize v-if="fullscreen" /><Maximize v-else /></button>
            </div>
          </template>
          <div class="design-layout-board" @pointerdown.capture="startGesture" @dragover="dragOver" @drop.prevent="drop" @dragleave.self="dropPreview = null">
              <DesignPlanCanvas ref="canvas" v-model:pan="pan" v-model:zoom="zoom" :snap="snap" :pan-mode="space || panMode" :show-grid="grid" :show-dimensions="dimensions"
                :drop-preview="dropPreview" :drop-invalid="dropInvalid" @duplicate="duplicate" @toggle-lock="toggleLock" @remove="removeSelected" @deselect="deselect"
                :width-mm="config.width * 1000" :depth-mm="config.depth * 1000" :entities="entities" :selected-id="selectedId" :selected-arch="selectedArch" :entrance="entrance" @select="inspectEntity" @select-arch="selectArch" @update-arch="updateArch" @move="updateEntity" @resize-wall="resizeWall" @rotate="applyRotation" />
          </div>
          <template #summary>
            <span>{{ infoLine }}</span>
            <span class="design-layout-toolbar-actions"><button type="button" class="design-bom-link" @click="showView('bom')">查看物料清单</button><span class="design-layout-zoom"><button type="button" aria-label="缩小" @click="zoom = Math.max(.5, zoom - .1)"><ZoomOut class="size-4" /></button><button title="恢复 100%" @click="zoom = 1"><b>{{ Math.round(zoom * 100) }}%</b></button><button type="button" aria-label="放大" @click="zoom = Math.min(3, zoom + .1)"><ZoomIn class="size-4" /></button><button aria-label="适应画布" title="适应画布" @click="resetView"><Scan class="size-4" /></button></span></span>
          </template>
          <template #footer>
            <p v-if="(fullscreen || collapsed) && editError" role="alert" class="px-3 text-xs text-destructive">{{ editError }}</p>
            <footer class="design-layout-foot"><span>{{ panMode || space ? '拖动画布平移 · 滚轮缩放' : selected?.locked ? '已锁定，解锁后可编辑' : selected ? 'Alt 拖动取消吸附 · 方向键微调 · Shift 精调 1 mm' : '滚轮缩放 · 空格拖动平移 · 点击构件编辑' }}</span>
              <DesignLayoutChecks :entities="committed" :config="config" :fixture-models="fixtureModels" @select="inspectEntity" />
            </footer>
          </template>
        </DesignPreviewPanel>

        <DesignLayoutControls ref="controls"
          v-if="view === 'plan'"
          :width="config.width" :depth="config.depth" :height="config.height" :wings="config.wings" :stations="config.stations"
           :entities="entities" :selected="selected" :selected-arch-index="selectedArch?.index" :checks="checks" :summary="summary" active-tab="layout" :height-mm="result?.heightMm" v-model:brief="brief"
          :fixture-models="fixtureModels" :fixture-models-state="fixtureModelsState"
          :edit-error="editError" drag-enabled @drag-module="dragged = $event; dropPreview = null"
          @duplicate="duplicate" @toggle-lock="toggleLock" @rotate-step="rotateStep"
          @update:width="changeConfig({ width: $event })" @update:depth="changeConfig({ depth: $event })" @update:height="changeConfig({ height: $event })"
          @update:wings="changeConfig({ wings: $event })" @update:stations="changeConfig({ stations: $event })"
          @update:active-tab="showWorkbenchView('art')"
          @add="addEntity" @add-top-arch="addTopArch" @select="selectEntity" @update-selected="updateSelected" @remove-selected="removeSelected"
        />
      </div>

    </main>
  </MainLayout>
</template>

<style scoped src="./editor-workspace.css"></style>
<style scoped>
.design-layout-board { min-height: 0; flex: 1; background: hsl(var(--muted) / .18); }
.design-layout-foot { display: flex; flex: none; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .8rem; min-height: 2.5rem; padding: 0 .8rem; border-top: 1px solid hsl(var(--border)); background: hsl(var(--toolbar, var(--card))); color: hsl(var(--muted-foreground)); font-size: .7rem; }
.design-layout-toolbar-actions { display: inline-flex; align-items: center; gap: .8rem; }
.design-bom-link { color: hsl(var(--muted-foreground)); font-size: .7rem; }
.design-bom-link:hover { color: hsl(var(--foreground)); }
.design-layout-zoom { display: inline-flex; align-items: center; gap: .45rem; }
.design-layout-zoom button { display: grid; place-items: center; color: hsl(var(--muted-foreground)); }
.design-layout-zoom b { min-width: 2.6rem; color: hsl(var(--foreground)); text-align: center; }
.design-layout-foot { justify-content: space-between; color: hsl(var(--muted-foreground)); }
@media (max-width: 800px) { .design-layout-board { flex: none; height: clamp(240px, 60vw, 460px); } }
@media (max-width: 520px) { .design-layout-foot { align-items: flex-start; flex-direction: column; justify-content: center; padding-block: .55rem; } }
.plan-tools { display: flex; flex-wrap: wrap; gap: .2rem; }
.plan-tools button { display: grid; place-items: center; width: 1.9rem; height: 1.9rem; border-radius: .4rem; color: hsl(var(--muted-foreground)); }
.plan-tools svg { width: 1rem; height: 1rem; }
.plan-tools button:disabled { opacity: .4; }
.plan-tools button:hover:not(:disabled), .plan-tools button[aria-pressed=true] { color: hsl(var(--primary)); background: hsl(var(--primary) / .1); }
.is-collapsed > .design-control-panel { display: none; }
.design-layout-workspace.is-fullscreen { position: fixed; inset: 0; z-index: 50; padding: .5rem; background: hsl(var(--background)); min-height: 0; grid-template-columns: minmax(0, 1fr); }
.is-fullscreen > .design-control-panel { display: none; }
.is-fullscreen .design-layout-preview { height: calc(100dvh - 1rem); }
.is-fullscreen .design-layout-board { flex: 1; height: auto; }
</style>
