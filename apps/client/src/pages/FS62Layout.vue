<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ArrowLeft, Download, Save, ZoomIn, ZoomOut } from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import MainLayout from '@/layouts/MainLayout.vue'
import { Button } from '@/components/ui/button'
import { FRAME_WIDTH_MM, TOTAL_HEIGHT_MM, calcBom, downloadBomXlsx } from '@/lib/fs62-bom'
import type { BoothPlan } from '@/services/api/booth-design'
import Fs62PlanCanvas from '@/features/fs62-layout/Fs62PlanCanvas.vue'
import Fs62LayoutControls from '@/features/fs62-layout/Fs62LayoutControls.vue'
import type { GeneratedLayoutDraft, LayoutEntity } from '@/features/fs62-layout/types'

const route = useRoute()
const router = useRouter()
const STORAGE_KEY = 'fs62.layout.draft.v1'
const GENERATED_KEY = 'fs62.generated-plan.v1'

const config = reactive({ width: 6, depth: 3, height: 2.5, wings: 'both' as 'both' | 'left' | 'right' | 'none', stations: 6, carpet: 'gray' as 'gray' | 'charcoal' | 'sand', category: 'audio' })
const entities = ref<LayoutEntity[]>([])
const selectedId = ref<string | null>(null)
const entrance = ref<GeneratedLayoutDraft['entrance']>('bottom')
const summary = ref('')
const checks = ref<string[]>([])
const activeTab = ref<'layout' | 'art'>('layout')
const zoom = ref(1)
const saveOk = ref(false)

const selected = computed(() => entities.value.find(entity => entity.id === selectedId.value) ?? null)
const bom = computed(() => calcBom(config))
const infoLine = computed(() => `${config.width * 1000} × ${config.depth * 1000} mm · 总高 ${TOTAL_HEIGHT_MM} mm · ${bom.value.wingCount + 1} 道墙 · ${bom.value.deskCount + 1} 件展具 · 0 道门槛 · 0 处拱形`)

function baseEntities(): LayoutEntity[] {
  const width = config.width * 1000
  const depth = config.depth * 1000
  const rearWidth = Math.min(width - FRAME_WIDTH_MM, (config.width - 1) * FRAME_WIDTH_MM)
  const rearX = (width - rearWidth) / 2
  const result: LayoutEntity[] = [{ id: 'rear-wall', name: '连续后墙', kind: 'wall', x: rearX, y: depth - 62, width: rearWidth, depth: 62, sku: 'FS62-992x2480', movable: false }]
  if (config.wings === 'both' || config.wings === 'left') result.push({ id: 'left-column', name: '左侧墙 / 立柱', kind: 'column', x: rearX, y: depth - 1054, width: 62, depth: 992, sku: 'W3094', movable: false })
  if (config.wings === 'both' || config.wings === 'right') result.push({ id: 'right-column', name: '右侧墙 / 立柱', kind: 'column', x: rearX + rearWidth - 62, y: depth - 1054, width: 62, depth: 992, sku: 'W3094', movable: false })
  const deskCount = Math.ceil(config.stations / 3)
  for (let index = 0; index < deskCount; index++) {
    const widthMm = 1556
    const x = deskCount === 1 ? width / 2 - widthMm / 2 : width / 2 - width * .325 + index * (width * .65 / (deskCount - 1)) - widthMm / 2
    result.push({ id: `display-${index + 1}`, name: index ? '右侧耳机展示柜' : '左侧耳机展示柜', kind: 'fixture', x, y: depth * .48, width: widthMm, depth: 560, movable: true })
  }
  result.push({ id: 'hero-table', name: '主推样品台', kind: 'fixture', x: width / 2 - 600, y: depth - 650, width: 1200, depth: 480, movable: true })
  return result
}

function fromGeneratedPlan(plan: BoothPlan, width: number, depth: number, height: number): LayoutEntity[] {
  config.width = width; config.depth = depth; config.height = height
  const toMm = (part: { x: number; y: number; width: number; depth: number }) => ({ x: part.x / 1000 * width * 1000, y: part.y / 1000 * depth * 1000, width: part.width / 1000 * width * 1000, depth: part.depth / 1000 * depth * 1000 })
  const mapped: LayoutEntity[] = []
  plan.walls.forEach((part, index) => mapped.push({ id: `generated-wall-${index}`, name: part.name || '识别墙体', kind: 'wall', ...toMm(part), movable: true }))
  plan.storageRooms.forEach((part, index) => mapped.push({ id: `generated-storage-${index}`, name: part.name || '储藏间', kind: 'fixture', color: 'hsl(161 32% 78%)', ...toMm(part), movable: true }))
  plan.fixtures.forEach((part, index) => mapped.push({ id: `generated-fixture-${index}`, name: part.name || '功能模块', kind: 'fixture', ...toMm(part), movable: true }))
  return mapped.length ? mapped : baseEntities()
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
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved) {
      const data = JSON.parse(saved) as { config?: Partial<typeof config>; entities?: LayoutEntity[]; entrance?: GeneratedLayoutDraft['entrance']; summary?: string; checks?: string[] }
      Object.assign(config, data.config)
      entities.value = data.entities?.length ? data.entities : baseEntities()
      entrance.value = data.entrance ?? 'bottom'; summary.value = data.summary ?? ''; checks.value = data.checks ?? []
      return
    }
  } catch { /* use clean template */ }
  const width = Number(route.query.width)
  const depth = Number(route.query.depth)
  if ([3, 4, 5, 6].includes(width)) config.width = width
  if ([3, 4].includes(depth)) config.depth = depth
  entities.value = baseEntities()
}

function selectEntity(id: string) { selectedId.value = id }
function updateEntity(payload: { id: string; x: number; y: number }) { updateSelected(payload) }
function updateSelected(patch: Partial<LayoutEntity>) {
  if (!selectedId.value) return
  const entity = entities.value.find(item => item.id === selectedId.value)
  if (entity) Object.assign(entity, patch)
}
function removeSelected() {
  if (!selectedId.value) return
  entities.value = entities.value.filter(entity => entity.id !== selectedId.value)
  selectedId.value = null
}
function addEntity(kind: 'wall' | 'door' | 'fixture') {
  const width = config.width * 1000
  const depth = config.depth * 1000
  const isWall = kind === 'wall'
  const isDoor = kind === 'door'
  const entity: LayoutEntity = {
    id: `${kind}-${Date.now()}`,
    name: isWall ? '新增墙体' : isDoor ? '成品门' : '功能展柜',
    kind,
    x: Math.max(80, width / 2 - (isWall ? 496 : 600)),
    y: Math.max(90, depth / 2 - (isWall ? 31 : 280)),
    width: isWall ? 992 : isDoor ? 992 : 1200,
    depth: isWall ? 62 : isDoor ? 120 : 560,
    movable: true,
  }
  entities.value.push(entity); selectedId.value = entity.id
}
function saveDraft() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ config: { ...config }, entities: entities.value, entrance: entrance.value, summary: summary.value, checks: checks.value }))
  saveOk.value = true
  window.setTimeout(() => { saveOk.value = false }, 1800)
}
function downloadExcel() {
  if (!bom.value.errors.length) downloadBomXlsx(config, bom.value, `FS62_${config.width}x${config.depth}_物料清单`)
}
function openGeneratedPlan(plan: BoothPlan, width: number, depth: number, height: number) {
  entities.value = fromGeneratedPlan(plan, width, depth, height)
  summary.value = plan.summary; checks.value = plan.checks; entrance.value = plan.entrance
}
function receiveConfig(key: 'width' | 'depth' | 'height', value: number) {
  config[key] = value
  entities.value = baseEntities()
  selectedId.value = null
}
function receiveStations(value: number) {
  config.stations = value
  entities.value = baseEntities()
  selectedId.value = null
}

watch(() => config.wings, () => { entities.value = baseEntities(); selectedId.value = null })
onMounted(restoreDraft)
</script>

<template>
  <MainLayout>
    <main id="main-content" class="fs62-layout-page">
      <header class="fs62-layout-head">
        <div>
          <RouterLink class="fs62-layout-back" to="/ai-workbench/fs62/workbench"><ArrowLeft class="size-4" /> 返回方案设计</RouterLink>
          <div class="fs62-layout-crumb">FS62 Studio <span>/</span> 方案设计 <span>/</span> 平面布局</div>
          <h1>平面布局</h1>
          <p>调整墙体、展具与入口位置，确认展台的真实落地尺寸。</p>
        </div>
        <div class="fs62-layout-actions">
          <Button variant="outline" size="sm" @click="saveDraft"><Save class="size-4" /> {{ saveOk ? '已保存 ✓' : '保存方案' }}</Button>
        </div>
      </header>

      <section class="fs62-layout-routes" aria-label="设计步骤">
        <button type="button" @click="router.push('/ai-workbench/fs62/workbench')"><span>360° 查看</span><small>空间效果</small></button>
        <button type="button" @click="router.push('/ai-workbench/fs62/workbench')"><span>效果图</span><small>三视角预览</small></button>
        <button type="button" class="active"><span>平面布局</span><small>墙体与展具</small></button>
        <button type="button" @click="router.push('/ai-workbench/fs62/workbench')"><span>画面稿</span><small>逐面编辑</small></button>
        <button type="button" @click="router.push('/ai-workbench/fs62/workbench')"><span>框架图</span><small>结构检查</small></button>
        <button type="button" @click="router.push('/ai-workbench/fs62/workbench')"><span>方案清单</span><small>物料导出</small></button>
      </section>

      <div class="fs62-layout-workspace">
        <section class="fs62-layout-preview">
          <header class="fs62-layout-panel-head"><h2>方案预览</h2><span>可拖动展具 · 点击查看属性</span></header>
          <div class="fs62-layout-board">
            <Fs62PlanCanvas :width-mm="config.width * 1000" :depth-mm="config.depth * 1000" :entities="entities" :selected-id="selectedId" :entrance="entrance" :zoom="zoom" @select="selectEntity" @move="updateEntity" />
          </div>
          <div class="fs62-layout-toolbar"><span>{{ infoLine }}</span><span class="fs62-layout-zoom"><button type="button" aria-label="缩小" @click="zoom = Math.max(.8, zoom - .1)"><ZoomOut class="size-4" /></button><b>{{ Math.round(zoom * 100) }}%</b><button type="button" aria-label="放大" @click="zoom = Math.min(1.3, zoom + .1)"><ZoomIn class="size-4" /></button></span></div>
          <footer class="fs62-layout-foot"><span>布局编辑器</span><span>拖动展具调整位置 · 点击墙体或立柱查看接头</span><span>撤销</span></footer>
        </section>

        <Fs62LayoutControls
          :width="config.width" :depth="config.depth" :height="config.height" :wings="config.wings" :stations="config.stations"
          :entities="entities" :selected="selected" :checks="checks" :summary="summary" :active-tab="activeTab"
          @update:width="receiveConfig('width', $event)" @update:depth="receiveConfig('depth', $event)" @update:height="config.height = $event"
          @update:wings="config.wings = $event" @update:stations="receiveStations($event)" @update:active-tab="activeTab = $event"
          @add="addEntity" @select="selectEntity" @update-selected="updateSelected" @remove-selected="removeSelected"
        />
      </div>

      <div class="fs62-layout-bottom-actions"><button type="button" @click="router.push('/ai-workbench/fs62/workbench')">填写主题与装饰</button><button type="button" @click="router.push('/ai-workbench/fs62/workbench')">检查三维布局</button><button type="button" class="primary" @click="activeTab = 'art'">画面设计 <span>→</span></button><Button variant="outline" size="sm" :disabled="Boolean(bom.errors.length)" @click="downloadExcel"><Download class="size-4" /> 下载物料清单</Button></div>
    </main>
  </MainLayout>
</template>

<style scoped>
.fs62-layout-page { width: min(100% - 2rem, 1320px); margin: 0 auto; padding: 1.3rem 0 3.5rem; }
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
.fs62-layout-routes button:hover,.fs62-layout-routes button.active { border-color: hsl(var(--warning)); background: hsl(var(--warning) / .07); }
.fs62-layout-routes span { color: hsl(var(--foreground)); font-size: .78rem; font-weight: 700; }
.fs62-layout-routes small { color: hsl(var(--muted-foreground)); font-size: .65rem; }
.fs62-layout-workspace { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(350px, .88fr); gap: .8rem; align-items: stretch; }
.fs62-layout-preview { display: flex; min-width: 0; flex-direction: column; overflow: hidden; border: 1px solid hsl(var(--border)); border-radius: .75rem; background: hsl(var(--card)); }
.fs62-layout-panel-head { display: flex; align-items: center; justify-content: space-between; gap: .7rem; min-height: 3.2rem; padding: 0 1rem; border-bottom: 1px solid hsl(var(--border)); }
.fs62-layout-panel-head h2 { margin: 0; font-size: 1rem; }
.fs62-layout-panel-head span { color: hsl(var(--muted-foreground)); font-size: .7rem; }
.fs62-layout-board { min-height: 560px; background: hsl(var(--muted) / .18); }
.fs62-layout-toolbar,.fs62-layout-foot { display: flex; align-items: center; justify-content: space-between; gap: .8rem; min-height: 2.5rem; padding: 0 .8rem; border-top: 1px solid hsl(var(--border)); color: hsl(var(--muted-foreground)); font-size: .7rem; }
.fs62-layout-zoom { display: inline-flex; align-items: center; gap: .45rem; }
.fs62-layout-zoom button { display: grid; place-items: center; color: hsl(var(--muted-foreground)); }
.fs62-layout-zoom b { min-width: 2.6rem; color: hsl(var(--foreground)); text-align: center; }
.fs62-layout-foot { justify-content: space-between; color: hsl(var(--muted-foreground)); }
.fs62-layout-bottom-actions { display: flex; justify-content: flex-end; gap: .5rem; margin-top: .7rem; }
.fs62-layout-bottom-actions button:not(.primary) { min-height: 2.3rem; padding: .35rem .75rem; border: 1px solid hsl(var(--border)); border-radius: .45rem; background: hsl(var(--card)); color: hsl(var(--foreground)); font-size: .75rem; }
.fs62-layout-bottom-actions .primary { min-height: 2.3rem; padding: .35rem 1.5rem; border-radius: .45rem; background: hsl(var(--warning)); color: hsl(var(--foreground)); font-size: .75rem; font-weight: 700; }
@media (max-width: 1050px) { .fs62-layout-workspace { grid-template-columns: minmax(0, 1.35fr) minmax(320px, .9fr); } .fs62-layout-routes { grid-template-columns: repeat(3, 1fr); } }
@media (max-width: 800px) { .fs62-layout-head { align-items: flex-start; flex-direction: column; } .fs62-layout-workspace { grid-template-columns: 1fr; } .fs62-layout-board { min-height: 460px; } .fs62-layout-bottom-actions { flex-wrap: wrap; } }
@media (max-width: 520px) { .fs62-layout-page { width: min(100% - 1rem, 1320px); } .fs62-layout-routes { grid-template-columns: repeat(2, 1fr); } .fs62-layout-panel-head { align-items: flex-start; flex-direction: column; justify-content: center; } .fs62-layout-board { min-height: 360px; } .fs62-layout-toolbar,.fs62-layout-foot { align-items: flex-start; flex-direction: column; justify-content: center; padding-block: .55rem; } }
</style>
