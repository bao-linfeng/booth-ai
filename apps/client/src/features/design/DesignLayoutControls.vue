<script setup lang="ts">
import { overHeightFixtures, placementError } from './useLayoutEditing'
import { planAngle, rotateEntity, positionIsClear } from './placement-geometry'
import { planTone, wallTone } from './plan-colors'
import { computed, nextTick, ref, watch } from 'vue'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import DesignControlSurface from './DesignControlSurface.vue'
import ModuleIcon from './DesignModuleIcon.vue'
import { Palette, Package, PanelsTopLeft, Blocks, Box, Layers, SlidersHorizontal, ChevronDown, Copy, Lock, LockOpen, Plus, RotateCcw, RotateCw, Trash2 } from 'lucide-vue-next'
import type { LayoutArch, LayoutBrief, LayoutEntity, LayoutEntityKind } from './types'
import { listDesignFixtures, type DesignFixture } from '@/services/api/design/fixtures'
import { PRODUCT_NAME, ARCH_SPANS, FRAME_WIDTH_MM, FRAME_THICKNESS_MM, DOOR_HEIGHTS, confirmationErrorFor, wallModules, WALL_THICKNESSES, FRAME_HEIGHT_MM, DEFAULT_ARCH_REACH, ARCH_MODULE_MM, ARCH_OFFSET_STEP_MM, archFits, archReachOptions, inwardArchSide, outOfBoundsArchWalls, wallFrame } from './product-system'
import Button from '@/components/ui/button/Button.vue'
import Input from '@/components/ui/input/Input.vue'
import Textarea from '@/components/ui/textarea/Textarea.vue'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'

type ModuleOptions = { name: string; depth?: number; height?: number; bare?: boolean; angle?: number; fixtureKind?: LayoutEntity['fixtureKind'] }

const props = defineProps<{
  dragEnabled?: boolean
  editError?: string
  width: number
  depth: number
  height: number
  wings: 'both' | 'left' | 'right' | 'none'
  stations: number
  entities: LayoutEntity[]
  selected: LayoutEntity | null
  selectedArchIndex?: number
  checks: string[]
  summary: string
  activeTab: 'layout' | 'art'
  heightMm?: number
  brief?: LayoutBrief
  rendering?: boolean
  renderDisabled?: boolean
  hasRender?: boolean
  fixtureModels?: DesignFixture[]
  fixtureModelsState?: 'loading' | 'ready' | 'unavailable'
}>()

const surface = ref<InstanceType<typeof DesignControlSurface>>()
const panelTitle = computed(() => props.activeTab === 'layout' ? '布局设置' : '画面设置')

const emit = defineEmits<{
  'update:width': [value: number]
  'update:depth': [value: number]
  'update:height': [value: number]
  'update:wings': [value: 'both' | 'left' | 'right' | 'none']
  'update:stations': [value: number]
  'update:activeTab': [value: 'layout' | 'art']
  'update:brief': [value: LayoutBrief]
  addTopArch: [wallId: string, arch: LayoutArch]
  add: [kind: LayoutEntityKind, options: ModuleOptions]
  dragModule: [payload: { kind: LayoutEntityKind; options: ModuleOptions } | null]
  duplicate: []
  toggleLock: []
  rotateStep: [degrees: number]
  select: [id: string]
  updateSelected: [payload: Partial<LayoutEntity>]
  removeSelected: []
  renderArtwork: []
  generateRender: []
}>()

const hasWalls = computed(() => props.entities.some(e => e.kind === 'wall' || e.kind === 'column'))

const wallEntities = computed(() => props.entities.filter(entity => entity.kind === 'wall' || entity.kind === 'column'))
const archHosts = computed(() => wallEntities.value.filter(entity => entity.kind === 'wall'))
const archHostId = ref('')
const archHost = computed(() => archHosts.value.find(wall => wall.id === archHostId.value) ?? archHosts.value[0])
const selectedFixtureModel = computed(() => props.fixtureModels?.find(model => model.id === props.selected?.modelId))
const thumbnails = ref(new Map<string, string>())
const thumbnailFor = (model: DesignFixture) => thumbnails.value.get(model.id) ?? model.thumbnail
let refreshingThumbnails = false
let retryAfter = 0

async function thumbnailFailed(model: DesignFixture, event: Event) {
  if ((event.target as HTMLImageElement).getAttribute('src') !== thumbnailFor(model)) return
  thumbnails.value.set(model.id, '')
  // Lazy images can all hit expired signed URLs when the picker opens.
  if (refreshingThumbnails || Date.now() < retryAfter) return
  refreshingThumbnails = true
  try {
    const models = await listDesignFixtures()
    for (const item of models) thumbnails.value.set(item.id, item.thumbnail ?? '')
  } finally {
    retryAfter = Date.now() + 30_000
    refreshingThumbnails = false
  }
}

function onFixturePickerOpen(open: boolean) {
  if (!open || refreshingThumbnails || Date.now() < retryAfter) return
  for (const [id, url] of thumbnails.value) {
    if (!url) thumbnails.value.delete(id)
  }
}
const selectedFixtureKind = computed(() => props.selected?.fixtureKind ?? selectedFixtureModel.value?.kind)
const compatibleFixtureModels = computed(() => props.fixtureModels?.filter(model => !selectedFixtureKind.value || model.kind === selectedFixtureKind.value) ?? [])
const selectedModelOverLimit = computed(() => Boolean(selectedFixtureModel.value && selectedFixtureModel.value.height + 15 > props.height * 1000))
const overLimit = computed(() => overHeightFixtures(props.entities, props.fixtureModels ?? [], props.height))
const selectedName = computed(() => props.selected?.name || '未选择模块')
const doorHeight = ref(FRAME_HEIGHT_MM)
const reviewAcknowledged = ref(false)
const archSpan = ref(ARCH_MODULE_MM)
const archReach = ref(DEFAULT_ARCH_REACH)
const archOffset = ref(0)
const fixtureModules = [
  { name: '展柜', fixtureKind: 'display' }, { name: '接待台', fixtureKind: 'counter' },
  { name: '洽谈桌椅', fixtureKind: 'meeting' }, { name: '通用家具', fixtureKind: 'other' },
] as const
const panels = [
  { id: 'library', title: '构件库', icon: Blocks },
  { id: 'booth', title: '展台', icon: Box },
  { id: 'layers', title: '图层', icon: Layers },
  { id: 'properties', title: '属性', icon: SlidersHorizontal },
] as const
const artPanel = ref('art')
const artPanels = [
  { id: 'art', title: '画面设计', icon: Palette },
  { id: 'brand', title: '品牌与商品', icon: Package },
  { id: 'face', title: '单面画面', icon: PanelsTopLeft },
] as const
const panel = ref('library')
const category = ref('全部')
const previousPanel = ref('library')
const groups = computed(() => [
  { name: '墙体', items: wallEntities.value },
  { name: '展具', items: props.entities.filter(item => item.kind === 'fixture') },
  { name: '门', items: props.entities.filter(item => item.kind === 'door') },
].filter(group => group.items.length))
function status(item: LayoutEntity) {
  if (invalidArchWalls.value.includes(item)) return '顶部越界'
  if (overLimit.value.some(entry => entry.id === item.id)) return '超高'
  return item.unconfirmed ? '待确认' : ''
}
function inspect(id?: string) {
  surface.value?.reveal()
  if (id) emit('select', id)
  panel.value = 'properties'
}
function leaveProperties() {
  if (panel.value === 'properties') panel.value = previousPanel.value
}
function lockLayer(id: string) {
  emit('select', id)
  emit('toggleLock')
}
defineExpose({ inspect, leaveProperties })
watch(panel, value => {
  if (value !== 'properties') previousPanel.value = value
})
watch(() => props.selected?.id, id => {
  if (!id) leaveProperties()
})
const rotation = computed(() => props.selected ? ((planAngle(props.selected) % 360) + 360) % 360 : 0)
const columnOptions = { name: FRAME_THICKNESS_MM + ' 立柱' }
const doorOptions = computed(() => ({ name: '成品门', height: doorHeight.value }))

function dragModule(event: DragEvent, kind: LayoutEntityKind, options: ModuleOptions) {
  if (!props.dragEnabled || !event.dataTransfer) return
  emit('dragModule', { kind, options })
  const payload = JSON.stringify({ kind, options })
  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData('application/x-design-module', payload)
  event.dataTransfer.setData('text/plain', payload)
}

const selectedAngle = computed(() => props.selected ? Math.abs(planAngle(props.selected)) % 180 : 0)
const rotatedWall = computed(() => {
  const wall = props.selected
  if (wall?.kind !== 'wall') return null
  const next = rotateEntity(wall, planAngle(wall) + 90, widthMm.value, depthMm.value)
  return next && positionIsClear(next, next.x, next.y, props.entities)
    && !outOfBoundsArchWalls([next], widthMm.value, depthMm.value).length ? next : null
})
const widthMm = computed(() => Math.round(props.width * 1000))
const depthMm = computed(() => Math.round(props.depth * 1000))
const wallLength = computed(() => (selectedAngle.value === 90 ? props.selected?.depth : props.selected?.width) ?? 0)
const archHostLength = computed(() => props.selected ? wallFrame(props.selected, depthMm.value).length : 0)
const wallLengthOptions = computed(() => {
  const wall = props.selected
  if (wall?.kind !== 'wall') return []
  const maxLength = Math.hypot(widthMm.value, depthMm.value)
  const options: number[] = []
  for (let length = ARCH_MODULE_MM; length <= maxLength; length += ARCH_MODULE_MM) {
    const candidate = { ...wall, angle: planAngle(wall), [selectedAngle.value === 90 ? 'depth' : 'width']: length }
    if (!placementError(candidate, props.entities, widthMm.value, depthMm.value)) options.push(length)
  }
  return options
})
const wallThicknessOptions = computed(() => {
  const options = [...WALL_THICKNESSES]
  const selectedThickness = selectedAngle.value === 90 ? props.selected?.width : props.selected?.depth
  const thickness = selectedThickness === undefined ? undefined : Math.round(selectedThickness)
  if (thickness && !options.includes(thickness)) options.push(thickness)
  return options.sort((a, b) => a - b)
})
const newArch = computed(() => ({ span: archSpan.value, reach: archReach.value, offset: archOffset.value }))
const canAddArch = computed(() => props.selected?.kind === 'wall'
  && reachOptions(props.selected, newArch.value).includes(archReach.value)
  && (props.selected.arches?.length ?? 0) < 12)
const invalidArchWalls = computed(() => outOfBoundsArchWalls(archHosts.value, widthMm.value, depthMm.value))
const confirmationError = computed(() => {
  const entity = props.selected
  if (!entity?.unconfirmed) return ''
  return confirmationErrorFor(entity, widthMm.value, depthMm.value) || placementError(entity, props.entities, widthMm.value, depthMm.value)
})
watch(() => {
  const entity = props.selected
  return entity && [entity.id, entity.kind, entity.x, entity.y, entity.width, entity.depth, entity.height, entity.angle, widthMm.value, depthMm.value, JSON.stringify(entity.arches)]
}, () => { reviewAcknowledged.value = false })
function enterArtDesign() {
  if (!overLimit.value.length) emit('update:activeTab', 'art')
}

function changeNumber(event: Event, key: 'x' | 'y' | 'width' | 'depth' | 'height') {
  const input = event.target as HTMLInputElement
  const value = input.valueAsNumber
  if (key === 'height') emit('update:height', value / 1000)
  else emit('updateSelected', { [key]: value })
  // A rejected patch leaves the prop unchanged, so Vue won't reset the input.
  void nextTick(() => {
    const current = key === 'height' ? Math.round(props.height * 1000) : props.selected?.[key]
    if (current === undefined || input.valueAsNumber === current) return
    input.value = String(current)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function inwardSide(wall: LayoutEntity) {
  return inwardArchSide(wall, widthMm.value, depthMm.value)
}

function reachOptions(wall: LayoutEntity, arch: LayoutArch) {
  return archReachOptions(wall, arch, widthMm.value, depthMm.value)
}

function updateWallLength(length: number) {
  emit('updateSelected', selectedAngle.value === 90 ? { depth: length } : { width: length })
}

function updateWallThickness(thickness: number) {
  emit('updateSelected', selectedAngle.value === 90 ? { width: thickness } : { depth: thickness })
}

watch(() => props.selected, wall => {
  if (wall?.kind === 'wall') archHostId.value = wall.id
})

const openArches = ref<string>()
watch(() => [props.selected?.id, props.selected?.arches?.length, props.selectedArchIndex], () => {
  openArches.value = props.selected?.arches?.length ? 'arches' : undefined
}, { immediate: true })

const nextTopArch = computed<LayoutArch | undefined>(() => {
  const wall = archHost.value
  if (!wall || wall.locked || (wall.arches?.length ?? 0) >= 12) return
  const { length } = wallFrame(wall, depthMm.value)
  for (const span of [2 * ARCH_MODULE_MM, ARCH_MODULE_MM]) {
    for (let offset = 0; offset + span <= length; offset += ARCH_OFFSET_STEP_MM) {
      if (!wall.arches?.some(arch => offset < arch.offset + arch.span && arch.offset < offset + span)) {
        const reach = reachOptions(wall, { span, offset, reach: 0 }).at(-1)
        if (reach !== undefined) return { span, reach, offset }
      }
    }
  }
})

function addTopArch() {
  const wall = archHost.value
  if (!wall || !nextTopArch.value) return
  emit('addTopArch', wall.id, nextTopArch.value)
}

function addArch() {
  if (!canAddArch.value || props.selected?.kind !== 'wall') return
  emit('updateSelected', { arches: [...(props.selected.arches ?? []), newArch.value] })
  archOffset.value += archSpan.value
}

function updateArch(index: number, patch: Partial<LayoutArch>) {
  const wall = props.selected
  const arch = wall?.arches?.[index]
  if (!wall || !arch) return false
  const next = { ...arch, ...patch }
  if (!archFits(wall, next, widthMm.value, depthMm.value)) return false
  emit('updateSelected', { arches: wall.arches?.map((item, archIndex) => archIndex === index ? next : item) })
  return true
}

function editArchOffset(index: number, arch: LayoutArch, event: Event) {
  const input = event.target as HTMLInputElement
  const max = Math.floor((archHostLength.value - arch.span) / ARCH_OFFSET_STEP_MM) * ARCH_OFFSET_STEP_MM
  const offset = Math.min(max, Math.max(0, Math.round(input.valueAsNumber / ARCH_OFFSET_STEP_MM) * ARCH_OFFSET_STEP_MM))
  input.value = String(updateArch(index, { offset }) ? offset : arch.offset)
}

function editArchSide(wall: LayoutEntity, index: number, arch: LayoutArch, side: -1 | 1) {
  const reach = reachOptions(wall, { ...arch, side }).filter(value => value <= arch.reach).at(-1)
  if (reach !== undefined) updateArch(index, { side, reach })
}
</script>

<template>
  <DesignControlSurface ref="surface" :title="panelTitle">
  <section class="design-control-panel" :aria-label="panelTitle">
    <Tabs v-if="activeTab === 'layout'" v-model="panel" class="layout-tabs">
      <TabsList class="panel-tabs" aria-label="布局设置">
        <TabsTrigger v-for="tab in panels" :key="tab.id" :value="tab.id" class="panel-tab">
          <component :is="tab.icon" class="size-4" />{{ tab.title }}
        </TabsTrigger>
      </TabsList>
      <TabsContent force-mount value="library" class="design-control-scroll design-library" @dragend="emit('dragModule', null)">
        <div class="categories">
          <Button v-for="name in ['全部', '墙体', '展具', '门', '顶部造型']" :key="name" variant="ghost" size="sm"
            :aria-pressed="category === name" @click="category = name">{{ name }}</Button>
        </div>
        <p class="design-control-hint mb-3">{{ dragEnabled ? '点击添加或拖入画布' : '点击添加构件' }}</p>
          <section v-show="category === '全部' || category === '墙体'" class="design-control-section">
            <h3>墙体</h3>
            <div class="design-module-grid">
              <Button v-for="module in wallModules" :key="module.name" type="button" variant="outline" class="design-module-button" :title="module.name" :draggable="dragEnabled" @dragstart="dragModule($event, 'wall', module)" @click="emit('add', 'wall', module)"><ModuleIcon :tone="wallTone(module.depth, module.bare)" />{{ module.name }}<Plus class="add-mark size-3" /></Button>
              <Button type="button" variant="outline" class="design-module-button" :title="columnOptions.name" :draggable="dragEnabled" @dragstart="dragModule($event, 'column', columnOptions)" @click="emit('add', 'column', columnOptions)"><ModuleIcon tone="column" />{{ columnOptions.name }}<Plus class="add-mark size-3" /></Button>
            </div>
          </section>

          <section v-show="category === '全部' || category === '展具'" class="design-control-section">
            <h3>展具</h3>
            <div class="design-module-grid">
              <Button v-for="module in fixtureModules" :key="module.name" type="button" variant="outline" class="design-module-button" :title="module.name" :draggable="dragEnabled" @dragstart="dragModule($event, 'fixture', module)" @click="emit('add', 'fixture', module)"><ModuleIcon :tone="module.fixtureKind" />{{ module.name }}<Plus class="add-mark size-3" /></Button>
            </div>
          </section>
          <section v-show="category === '全部' || category === '门'" class="design-control-section">
            <h3>门</h3>
            <label>成品门尺寸<Select :model-value="String(doorHeight)" @update:model-value="doorHeight = Number($event)"><SelectTrigger class="design-select-trigger"><SelectValue /></SelectTrigger><SelectContent><SelectItem v-for="size in DOOR_HEIGHTS" :key="size" :value="String(size)">{{ FRAME_WIDTH_MM }} × {{ size }} mm</SelectItem></SelectContent></Select></label>
            <Button type="button" variant="outline" :draggable="dragEnabled" @dragstart="dragModule($event, 'door', doorOptions)" @click="emit('add', 'door', doorOptions)"><Plus class="size-4" data-plan-tone="door" style="color: hsl(var(--plan-color))" /> 添加成品门</Button>
          </section>


          <section v-if="brief" v-show="category === '全部' || category === '顶部造型'" class="design-control-section" aria-label="顶部造型">
            <h3>顶部造型</h3>
            <Button v-for="wall in invalidArchWalls" :key="wall.id" type="button" variant="link" class="design-outline-button design-control-error" @click="inspect(wall.id)">
              {{ wall.name }}：顶部造型超出可用范围，点击调整
            </Button>
            <label>依附墙体
              <Select :model-value="archHost?.id" :disabled="!archHosts.length" @update:model-value="archHostId = String($event)">
                <SelectTrigger class="design-select-trigger" aria-label="依附墙体"><SelectValue placeholder="暂无可用墙体" /></SelectTrigger>
                <SelectContent><SelectItem v-for="wall in archHosts" :key="wall.id" :value="wall.id">{{ wall.name }}{{ wall.unconfirmed ? '（尺寸待核）' : '' }}</SelectItem></SelectContent>
              </Select>
            </label>
            <Button v-if="archHost?.arches?.length" type="button" variant="outline" class="design-outline-button" @click="inspect(archHost.id)">编辑此墙的顶部造型（{{ archHost.arches.length }}）</Button>
            <Button type="button" variant="outline" class="design-component-row design-top-arch-button" :disabled="!nextTopArch" @click="addTopArch">
              <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 7h10a7 7 0 0 1 7 7v7M3 3v8" /></svg>
              <span><strong>添加顶部拱形</strong><small>平顶伸出，圆角转向落地立板</small></span>
              <Plus class="size-4" aria-hidden="true" />
            </Button>
            <p v-if="!archHost" class="design-control-hint">请先添加墙体或确认识别墙体的尺寸。</p>
            <p v-else-if="archHost.locked" class="design-control-hint">请先解锁此墙，或选择另一道墙体。</p>
            <p v-else-if="archHost.unconfirmed" class="design-control-hint">可先把顶部造型挂到待核墙体；确认墙体尺寸后才会纳入清单。</p>
            <p v-else-if="!nextTopArch" class="design-control-hint">当前墙体没有可用的拱形位置，请选择另一道墙体。</p>
          </section>
      </TabsContent>
      <TabsContent force-mount value="booth" class="design-control-scroll design-booth-settings">
          <section class="design-control-section">
            <h3>展台尺寸 <span>{{ width * depth }} ㎡</span></h3>
            <div class="dimensions">
            <label>正面宽
              <Select :model-value="String(width)" @update:model-value="emit('update:width', Number($event))">
                <SelectTrigger class="design-select-trigger"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem v-for="size in [3, 4, 5, 6]" :key="size" :value="String(size)">{{ size }} 米</SelectItem></SelectContent>
              </Select>
            </label>
            <label>展位进深
              <Select :model-value="String(depth)" @update:model-value="emit('update:depth', Number($event))">
                <SelectTrigger class="design-select-trigger"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem v-for="size in [3, 4]" :key="size" :value="String(size)">{{ size }} 米</SelectItem></SelectContent>
              </Select>
            </label>
            </div>
            <label>场馆限高
              <span class="design-input-unit"><Input :model-value="Math.round(height * 1000)" type="number" min="2400" max="6000" step="50" @change="changeNumber($event, 'height')" /><small>mm</small></span>
            </label>
            <p v-if="heightMm" class="design-control-hint">搭建含地面总高 {{ heightMm }} mm</p>
          </section>

          <section class="design-control-section">
            <h3>预设侧墙</h3>
            <div class="design-pill-grid">
              <Button v-for="option in [{ value: 'both', label: '左右都有' }, { value: 'left', label: '仅左侧' }, { value: 'right', label: '仅右侧' }, { value: 'none', label: '无侧墙' }]" :key="option.value" type="button" variant="outline" :class="['design-option-button', wings === option.value && 'active']" @click="emit('update:wings', option.value as typeof wings)">
                <svg viewBox="0 0 40 24" width="38" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="M3 4H37V21H3Z" stroke-dasharray="2 2" opacity=".3" />
                  <path d="M2 4H38" /><path v-if="['left','both'].includes(option.value)" d="M3 4V21" />
                  <path v-if="['right','both'].includes(option.value)" d="M37 4V21" />
                </svg>
                {{ option.label }}
              </Button>
            </div>
          </section>
        <section v-if="brief" class="design-control-section design-brief-section" aria-label="主题与装饰">
          <h3>主题与装饰</h3>
          <label>展示主题
            <Input :model-value="brief.theme" maxlength="80" placeholder="例如 新品体验展" @update:model-value="emit('update:brief', { ...brief, theme: String($event) })" />
          </label>
          <label>装饰与效果要求
            <Textarea :model-value="brief.decor" maxlength="800" rows="4" placeholder="例如 主色、墙面画面、灯光和软装" @update:model-value="emit('update:brief', { ...brief, decor: String($event) })" />
          </label>
        </section>
      </TabsContent>
      <TabsContent force-mount value="layers" class="design-control-scroll">
        <p class="design-control-hint">{{ entities.length ? '单击选中，双击编辑属性' : '请先从构件库添加构件' }}</p>
        <details v-for="group in groups" :key="group.name" open>
          <summary>{{ group.name }}（{{ group.items.length }}）<ChevronDown class="size-4" /></summary>
          <div v-for="entity in group.items" :key="entity.id" class="layer" :class="{ active: selected?.id === entity.id }">
            <Button variant="ghost" class="design-component-row min-w-0" :aria-pressed="selected?.id === entity.id"
              @click="emit('select', entity.id)" @dblclick="inspect(entity.id)" @keydown.enter.prevent="inspect(entity.id)">
              <i :data-plan-tone="planTone(entity)" />
              <span><strong>{{ entity.name }}</strong><small>{{ entity.sku || `${PRODUCT_NAME} 模块` }}</small></span>
              <small v-if="status(entity)" class="text-destructive">{{ status(entity) }}</small>
            </Button>
            <Button variant="ghost" size="icon" :aria-label="(entity.locked ? '解锁' : '锁定') + entity.name" @click="lockLayer(entity.id)">
              <Lock v-if="entity.locked" class="size-4" /><LockOpen v-else class="size-4" />
            </Button>
          </div>
        </details>
      </TabsContent>
      <TabsContent force-mount value="properties" class="design-control-scroll">
        <section v-if="selected" class="design-control-section design-selected-section">
          <div class="design-selected-heading">
            <h3>{{ selectedName }}</h3>
            <Button type="button" variant="ghost" size="icon" title="复制构件" aria-label="复制构件" @click="emit('duplicate')"><Copy class="size-4" /></Button>
            <Button type="button" variant="ghost" size="icon" :title="selected.locked ? '解锁构件' : '锁定构件'" :aria-label="selected.locked ? '解锁构件' : '锁定构件'" @click="emit('toggleLock')">
              <Lock v-if="selected.locked" class="size-4" /><LockOpen v-else class="size-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" class="text-destructive" :disabled="selected.locked" :aria-label="selectedArchIndex === undefined ? '删除模块' : '删除选中的顶部造型'" @click="emit('removeSelected')"><Trash2 class="size-4" /></Button>
          </div>
          <p v-if="selected.locked" class="design-control-hint">已锁定，解锁后可编辑。</p>
          <fieldset class="grid min-w-0 gap-2" :disabled="selected.locked" :inert="selected.locked">
            <div v-if="selected.kind !== 'column'" class="design-angle-row">
              <span>角度</span>
              <Button type="button" variant="outline" size="icon" title="逆时针旋转 45°" aria-label="逆时针旋转 45°" @click="emit('rotateStep', -45)"><RotateCcw class="size-4" /></Button>
              <Select :model-value="String(rotation)" @update:model-value="emit('rotateStep', Number($event) - rotation)">
                <SelectTrigger class="design-select-trigger" aria-label="旋转角度"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem v-for="degrees in [0, 45, 90, 135, 180, 225, 270, 315]" :key="degrees" :value="String(degrees)">{{ degrees }}°</SelectItem></SelectContent>
              </Select>
              <Button type="button" variant="outline" size="icon" title="顺时针旋转 45°" aria-label="顺时针旋转 45°" @click="emit('rotateStep', 45)"><RotateCw class="size-4" /></Button>
            </div>
            <div v-if="selected.unconfirmed" class="design-confirm-review">
              <p class="design-control-error">请核对构件位置、尺寸和结构规格；确认后将纳入清单及框架图。</p>
              <label class="design-review-acknowledgement"><input v-model="reviewAcknowledged" type="checkbox">我已核对构件位置、尺寸和规格</label>
              <Button type="button" variant="destructive" class="design-confirm-button" :disabled="Boolean(confirmationError) || !reviewAcknowledged" :aria-describedby="confirmationError ? 'design-confirm-error' : undefined" @click="emit('updateSelected', { unconfirmed: false })">确认构件信息并纳入清单</Button>
              <p v-if="confirmationError" id="design-confirm-error" class="design-control-error" role="alert">{{ confirmationError }}</p>
            </div>
            <div class="design-selected-grid">
              <label>X <Input :model-value="Math.round(selected.x)" type="number" @change="changeNumber($event, 'x')" /></label>
              <label>Y <Input :model-value="Math.round(selected.y)" type="number" @change="changeNumber($event, 'y')" /></label>
              <template v-if="selected.kind === 'wall'">
                <label class="design-wall-dimension">长度
                  <Select :model-value="String(wallLength)" @update:model-value="updateWallLength(Number($event))">
                    <SelectTrigger class="design-select-trigger"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem v-for="size in wallLengthOptions" :key="size" :value="String(size)">{{ size }} mm</SelectItem></SelectContent>
                  </Select>
                </label>
                <label class="design-wall-dimension">厚度
                  <Select :model-value="String(Math.round(selectedAngle === 90 ? selected.width : selected.depth))" @update:model-value="updateWallThickness(Number($event))">
                    <SelectTrigger class="design-select-trigger"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem v-for="size in wallThicknessOptions" :key="size" :value="String(size)">{{ size === FRAME_THICKNESS_MM ? `${size} mm（单排）` : `${size - 2 * FRAME_THICKNESS_MM} mm 端框 · 外厚 ${size} mm` }}</SelectItem></SelectContent>
                  </Select>
                </label>
              </template>
              <template v-else>
              <label>宽 <Input :model-value="Math.round(selected.width)" type="number" :disabled="selected.kind !== 'fixture' || Boolean(selected.modelId)" @change="changeNumber($event, 'width')" /></label>
              <label>深 <Input :model-value="Math.round(selected.depth)" type="number" :disabled="selected.kind !== 'fixture' || Boolean(selected.modelId)" @change="changeNumber($event, 'depth')" /></label>
              </template>
            </div>
            <!-- 展具模型选择器 -->
            <div v-if="selected.kind === 'fixture'" class="design-fixture-model-picker">
              <span class="design-fixture-model-label">展具模型</span>
              <div v-if="fixtureModelsState === 'loading'" class="design-fixture-model-hint">正在读取展具模型…</div>
              <div v-else-if="!fixtureModels?.length" class="design-fixture-model-hint">展具模型库暂不可用，将使用默认示意方块。</div>
              <template v-else>
                <Select
                  :model-value="selected.modelId ?? '__default__'"
                  @update:open="onFixturePickerOpen"
                  @update:model-value="(val: string) => {
                    const m = val !== '__default__' ? fixtureModels?.find(x => x.id === val) : undefined
                    emit('updateSelected', { modelId: m?.id, ...(m ? { fixtureKind: m.kind, width: m.width, depth: m.depth, height: m.height } : { height: undefined }) })
                  }"
                >
                  <SelectTrigger class="design-select-trigger design-fixture-model-select">
                    <SelectValue placeholder="默认示意方块">
                      <span v-if="selectedFixtureModel" class="design-fixture-selected-value">
                        <img v-if="thumbnailFor(selectedFixtureModel)" :src="thumbnailFor(selectedFixtureModel)" class="design-fixture-thumb design-fixture-thumb--selected" alt="" loading="lazy" @error="thumbnailFailed(selectedFixtureModel, $event)">
                        <span>{{ selectedFixtureModel.name }}<small>{{ selectedFixtureModel.width }} × {{ selectedFixtureModel.depth }} × {{ selectedFixtureModel.height }} mm</small></span>
                      </span>
                      <span v-else>默认示意方块</span>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__default__">默认示意方块</SelectItem>
                    <template v-for="group in ['公司展具', '通用展具']" :key="group">
                      <template v-if="compatibleFixtureModels.filter(m => m.group === group).length">
                        <div class="design-fixture-group-label">{{ group }}</div>
                        <SelectItem
                          v-for="m in compatibleFixtureModels.filter(x => x.group === group)"
                          :key="m.id"
                          :value="m.id"
                          :text-value="m.name"
                        >
                          <span class="design-fixture-option">
                            <img v-if="thumbnailFor(m)" :src="thumbnailFor(m)" class="design-fixture-thumb" alt="" loading="lazy" @error="thumbnailFailed(m, $event)">
                            <span>{{ m.name }}<small>{{ m.width }} × {{ m.depth }} × {{ m.height }} mm</small><small :class="{ 'design-fixture-over-limit': m.height + 15 > height * 1000 }">{{ m.height + 15 > height * 1000 ? '超出当前限高' : '符合当前限高' }}</small></span>
                          </span>
                        </SelectItem>
                      </template>
                    </template>
                  </SelectContent>
                </Select>
                <p v-if="selectedModelOverLimit" class="design-fixture-over-limit" role="status">当前型号超出展台限高，请更换型号或调整场馆限高。</p>
                <p v-if="(selected as LayoutEntity).modelId" class="design-control-hint">
                  {{ [fixtureModels?.find(m => m.id === (selected as LayoutEntity).modelId)?.publisher, fixtureModels?.find(m => m.id === (selected as LayoutEntity).modelId)?.license].filter(Boolean).join(' · ') }}
                </p>
                <p v-else class="design-control-hint">默认示意方块，可自由调整宽度和深度。</p>
              </template>
            </div>
            <Button v-if="selected.kind === 'wall'" type="button" variant="outline" class="design-outline-button mt-2" :disabled="!rotatedWall" @click="rotatedWall && emit('updateSelected', rotatedWall)">旋转墙体 90°</Button>
            <Accordion v-if="selected.kind === 'wall'" v-model="openArches" type="single" collapsible class="design-arches-accordion">
              <AccordionItem value="arches" class="design-arches-item">
                <AccordionTrigger class="design-arches-trigger">单端拱带（{{ selected.arches?.length ?? 0 }}）</AccordionTrigger>
                <AccordionContent class="design-arches-content">
              <p v-if="selected.unconfirmed && selected.arches?.length" class="design-control-hint">可编辑已绑定到此墙的顶部造型；确认墙体信息后才会纳入物料清单。</p>
              <div class="design-arches-dimensions" style="display: flex; flex-direction: column">
                <label>带宽<Select :model-value="String(archSpan)" @update:model-value="archSpan = Number($event)"><SelectTrigger class="design-select-trigger"><SelectValue /></SelectTrigger><SelectContent><SelectItem v-for="span in ARCH_SPANS" :key="span" :value="String(span)">{{ span }} mm</SelectItem></SelectContent></Select></label>
                <label>进深<Select :model-value="String(archReach)" @update:model-value="archReach = Number($event)"><SelectTrigger class="design-select-trigger"><SelectValue :placeholder="`${archReach} mm`" /></SelectTrigger><SelectContent><SelectItem v-for="size in reachOptions(selected, newArch)" :key="size" :value="String(size)">{{ size }} mm</SelectItem></SelectContent></Select></label>
                <label class="col-span-2">距墙起点（mm）<Input v-model.number="archOffset" type="number" min="0" :max="Math.max(0, archHostLength - archSpan)" :step="ARCH_OFFSET_STEP_MM" /></label>
              </div>
              <Button type="button" variant="outline" class="design-outline-button mt-2" :disabled="!canAddArch" @click="addArch"><Plus class="size-4" /> 添加单端拱带</Button>
              <div v-if="selected.arches?.length" class="design-arch-list">
                <div v-for="(arch, index) in selected.arches" :key="index" class="design-arch-editor" :class="{ 'is-selected': selectedArchIndex === index }">
                  <div class="design-arch-editor-heading"><strong>顶部造型 {{ index + 1 }}</strong><Button type="button" variant="ghost" size="icon" class="size-7" :aria-label="`移除拱带 ${index + 1}`" @click="emit('updateSelected', { arches: selected.arches.filter((_, i) => i !== index) })"><Trash2 class="size-4" /></Button></div>
                  <label>带宽<Select :model-value="String(arch.span)" @update:model-value="updateArch(index, { span: Number($event) })"><SelectTrigger class="design-select-trigger"><SelectValue /></SelectTrigger><SelectContent><SelectItem v-for="span in ARCH_SPANS" :key="span" :value="String(span)" :disabled="!archFits(selected, { ...arch, span }, widthMm, depthMm)">{{ span }} mm</SelectItem></SelectContent></Select></label>
                  <label>伸出深度<Select :model-value="String(arch.reach)" @update:model-value="updateArch(index, { reach: Number($event) })"><SelectTrigger class="design-select-trigger"><SelectValue v-if="reachOptions(selected, arch).includes(arch.reach)" /><span v-else>{{ arch.reach }} mm（超出可用范围）</span></SelectTrigger><SelectContent><SelectItem v-for="size in reachOptions(selected, arch)" :key="size" :value="String(size)">{{ size }} mm</SelectItem></SelectContent></Select></label>
                  <label>沿墙偏移<Input :model-value="arch.offset" type="number" min="0" :max="Math.max(0, archHostLength - arch.span)" :step="ARCH_OFFSET_STEP_MM" @change="editArchOffset(index, arch, $event)" /></label>
                  <label>伸出方向<Select :model-value="String(arch.side ?? inwardSide(selected))" @update:model-value="editArchSide(selected, index, arch, Number($event) as -1 | 1)"><SelectTrigger class="design-select-trigger"><SelectValue /></SelectTrigger><SelectContent><SelectItem :value="String(inwardSide(selected))" :disabled="!reachOptions(selected, { ...arch, side: inwardSide(selected) }).length">向展位内</SelectItem><SelectItem :value="String(-inwardSide(selected))" :disabled="!reachOptions(selected, { ...arch, side: inwardSide(selected) === 1 ? -1 : 1 }).length">向展位外</SelectItem></SelectContent></Select></label>
                </div>
              </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </fieldset>
        </section>
        <p v-else class="design-control-hint text-center py-8">在画布中选择构件以编辑属性</p>
      </TabsContent>
    </Tabs>
    <Tabs v-else v-model="artPanel" class="layout-tabs">
      <TabsList class="panel-tabs" aria-label="画面设置">
        <TabsTrigger v-for="tab in artPanels" :key="tab.id" :value="tab.id" class="panel-tab">
          <component :is="tab.icon" class="size-4" />{{ tab.title }}
        </TabsTrigger>
      </TabsList>
      <TabsContent v-for="tab in artPanels" :key="tab.id" force-mount :value="tab.id" class="design-control-scroll">
        <slot :name="tab.id" />
      </TabsContent>
      <slot name="artError" />
    </Tabs>

    <p v-if="editError" class="design-control-error px-3 py-2" role="alert">{{ editError }}</p>
    <p v-if="overLimit.length" class="design-control-error px-3 py-2" role="alert">{{ overLimit.map(item => item.name).join('、') }}超出限高。请更换符合限高的展具型号或提高场馆限高，再进入画面设计。</p>
    <footer class="design-control-footer">
      <template v-if="activeTab === 'layout'">
        <span v-if="!hasWalls" class="design-footer-hint" aria-label="先添加墙体才能进入画面设计">先添加墙体</span>
        <Button type="button" :disabled="!hasWalls" @click="enterArtDesign">画面设计 →</Button>
      </template>
      <template v-else>
        <p v-if="invalidArchWalls.length" class="design-control-error">{{ invalidArchWalls.map(wall => wall.name).join('、') }}上的顶部造型超出展位边界，请在“布局设置”中调整。</p>
        <Button type="button" variant="outline" @click="emit('renderArtwork')">更新画面稿</Button>
        <Button type="button" :disabled="renderDisabled || rendering || !hasWalls || invalidArchWalls.length > 0 || overLimit.length > 0" @click="emit('generateRender')">{{ rendering ? '正在生成效果图…' : hasRender ? '更新效果图 →' : '生成效果图 →' }}</Button>
      </template>
    </footer>
  </section>
  </DesignControlSurface>
</template>

<style scoped>
.design-control-panel { display: flex; overflow: hidden; border: 1px solid hsl(var(--border)); border-radius: var(--radius); min-height: 0; flex-direction: column; height: 100%; background: hsl(var(--card)); }
.design-control-scroll { position: relative; flex: 1; min-height: 0; overflow-y: auto; padding: .7rem; scrollbar-gutter: stable; }
.design-control-section { display: grid; gap: .5rem; margin-bottom: 1rem; padding: .75rem; border: 1px solid hsl(var(--border)); border-radius: var(--radius); background: hsl(var(--card)); }
.design-control-section h3 { display: flex; justify-content: space-between; margin: 0; font-size: 1rem; }
.design-control-section h3 span { color: hsl(var(--muted-foreground)); font-size: .75rem; font-weight: 500; }
.design-control-section label { display: grid; grid-template-columns: 5rem 1fr; align-items: center; gap: .5rem; color: hsl(var(--muted-foreground)); font-size: .875rem; }
.design-control-section :deep(.design-select-trigger) { height: 2.25rem; padding: 0 .55rem; font-size: .875rem; }
.design-control-section :deep(input) { height: 2.25rem; padding: 0 .55rem; font-size: .875rem; }
.design-input-unit { display: flex; align-items: center; gap: .3rem; }
.design-input-unit small { color: hsl(var(--muted-foreground)); }
.design-control-hint { margin: 0; color: hsl(var(--muted-foreground)); font-size: .75rem; }
.design-control-error { grid-column: 1 / -1; margin: 0; color: hsl(var(--destructive)); font-size: .875rem; white-space: normal; }
.design-confirm-review { display: grid; gap: .5rem; margin-top: .65rem; padding: .75rem; border: 1px solid hsl(var(--destructive) / .45); border-radius: var(--radius); background: hsl(var(--destructive) / .06); }
.design-review-acknowledgement { display: flex; align-items: flex-start; gap: .45rem; color: hsl(var(--foreground)); font-size: .75rem; line-height: 1.5; }
.design-review-acknowledgement input { width: 1rem; height: 1rem; margin-top: .12rem; flex: 0 0 auto; accent-color: hsl(var(--destructive)); }
.design-confirm-button { width: 100%; min-height: 2.65rem; font-weight: 700; }
.design-confirm-button:disabled { cursor: not-allowed; opacity: .5; }
.design-control-accordion { margin-bottom: 1rem; }
.design-accordion-trigger { justify-content: space-between; padding: 0; color: hsl(var(--primary)); font-size: .875rem; font-weight: 500; text-decoration: none; }
.design-accordion-content { padding-top: .5rem; }
.design-component-row { display: flex; height: auto; align-items: center; gap: .5rem; padding: .4rem; border-radius: .4rem; text-align: left; }
.design-component-row:hover,.design-component-row.active { background: hsl(var(--muted) / .65); }
i[data-plan-tone] { display: inline-block; flex: none; width: .65rem; height: .65rem; border-radius: .15rem; background: hsl(var(--plan-color)); }
.design-component-row i { width: 1.55rem; height: .8rem; }
.design-component-row span { display: grid; flex: 1; gap: .1rem; min-width: 0; }
.design-component-row strong { overflow: hidden; font-size: .75rem; text-overflow: ellipsis; white-space: nowrap; }
.design-component-row small { color: hsl(var(--muted-foreground)); font-size: .75rem; }
.design-component-row b { color: hsl(var(--muted-foreground)); font-size: 1rem; }
.design-top-arch-button { min-height: 2.7rem; padding: .45rem .55rem; }
.design-top-arch-button svg { color: hsl(var(--primary)); }
.design-top-arch-button small { white-space: normal; }
.design-brief-section label { grid-template-columns: minmax(0, 1fr); gap: .35rem; }
.design-brief-section :deep(textarea) { padding: .45rem .55rem; font-size: .875rem; resize: vertical; }
.design-outline-button { height: auto; min-height: 2.25rem; padding: .5rem .75rem; font-size: .875rem; }
.design-selected-heading { display: flex; align-items: center; justify-content: space-between; }
.design-selected-heading h3 { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.design-selected-heading :deep(button),.design-angle-row :deep(button:not([role="combobox"])) { width: 2rem; height: 2rem; }
.design-angle-row { display: grid; grid-template-columns: 1fr 2rem minmax(5rem, 1.5fr) 2rem; gap: .35rem; align-items: center; color: hsl(var(--muted-foreground)); font-size: .75rem; }
.design-control-scroll details { margin-bottom: .7rem; }
.design-control-scroll summary { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: .2rem; padding: .55rem; cursor: pointer; font-size: .75rem; }
.design-control-scroll summary::-webkit-details-marker { display: none; }
.design-control-scroll details[open] > summary svg { transform: rotate(180deg); }
.layout-tabs { display: flex; flex-direction: column; min-height: 0; flex: 1; container-type: inline-size; }
.panel-tabs { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; flex: none; height: 3.15rem; padding: 0 .45rem; background: transparent; border-radius: 0; border-bottom: 1px solid hsl(var(--border)); }
.panel-tab :deep(span) { display: flex; align-items: center; gap: .3rem; }
.panel-tab { height: 100%; gap: .3rem; padding: 0; font-size: .875rem; border-radius: 0; border-bottom: 2px solid transparent; }
.panel-tab[data-state="active"] { color: hsl(var(--primary)); border-color: currentColor; background: transparent; box-shadow: none; }
.layout-tabs .design-control-scroll { margin: 0; padding: 0 1rem 1rem; scrollbar-width: thin; scrollbar-gutter: auto; }
.layout-tabs [data-state="inactive"][role="tabpanel"] { display: none; }
.layout-tabs .design-control-section { border: none; padding: 1rem 0; margin: 0; border-radius: 0; border-bottom: 1px solid hsl(var(--border)); }
.layout-tabs .design-control-section:last-child { border: none; }
.categories { display: flex; gap: .2rem; flex-wrap: wrap; position: sticky; top: 0; z-index: 1; background: hsl(var(--card)); padding: .8rem 0 .5rem; }
.categories button { flex: auto; font-size: .75rem; height: 2.25rem; padding: 0 .35rem; }
.categories button[aria-pressed=true], .layer.active, .design-option-button.active { color: hsl(var(--primary)); background: hsl(var(--primary) / .09); }
.design-module-grid, .dimensions, .design-pill-grid { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: .5rem; }
.dimensions { grid-template-columns: repeat(2,minmax(0,1fr)); }
.design-control-section .dimensions label { grid-template-columns: 1fr; }
.design-pill-grid { grid-template-columns: repeat(4,minmax(0,1fr)); }
.design-option-button svg { width: 2rem; height: 1.3rem; }
.design-module-button, .design-option-button { position: relative; flex-direction: column; height: auto; gap: .35rem; padding: .55rem .15rem; font-size: .75rem; background: hsl(var(--muted) / .42); box-shadow: none; white-space: normal; }
.design-module-button:hover, .design-module-button:focus-visible, .design-option-button.active { border-color: hsl(var(--primary)); color: hsl(var(--primary)); }
.add-mark { position: absolute; top: .25rem; right: .25rem; opacity: 0; }
.design-module-button:hover .add-mark, .design-module-button:focus-visible .add-mark { opacity: 1; }
.layer { display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center; border-radius: .45rem; }
.design-control-scroll[role=tabpanel]:not(.design-library) { padding-top: .75rem; }
@container (max-width: 310px) {
  .design-module-grid, .design-pill-grid { grid-template-columns: repeat(2,minmax(0,1fr)); }
  .panel-tab svg { display: none; }
}
.design-library :deep(button[draggable="true"]) { cursor: grab; }
.design-library :deep(button[draggable="true"]:active) { cursor: grabbing; }
.design-selected-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: .4rem; }
.design-selected-grid label { display: grid; grid-template-columns: 1rem 1fr; gap: .25rem; font-size: .75rem; }
.design-selected-grid :deep(input) { height: 2rem; padding: 0 .45rem; }
.design-wall-dimension { grid-column: 1 / -1; grid-template-columns: 5rem minmax(0, 1fr) !important; }
.design-wall-dimension :deep([role="combobox"]) { width: 100%; min-width: 0; }
.design-arches-accordion { width: 100%; margin-top: .5rem; }
.design-arches-item { border: 0; }
.design-arches-trigger { padding: .4rem 0; text-align: left; }
.design-arches-content { padding-bottom: 0; }
.design-arches-dimensions { gap: .5rem; margin-top: .5rem; }
.design-arches-dimensions > label { width: 100%; }
.design-arch-list { display: grid; gap: .45rem; margin-top: .65rem; }
.design-arch-editor { display: grid; gap: .4rem; padding: .55rem; border: 1px solid hsl(var(--border)); border-radius: .45rem; }
.design-arch-editor.is-selected { border-color: hsl(var(--primary)); }
.design-arch-editor-heading { display: flex; align-items: center; justify-content: space-between; font-size: .75rem; }
.design-arch-editor > label { grid-template-columns: 5rem minmax(0, 1fr) !important; }
.design-control-footer { display: grid; grid-template-columns: 1fr; gap: .5rem; padding: .75rem; border-top: 1px solid hsl(var(--border)); }
.design-control-footer:has(button + button) { grid-template-columns: 1fr 1.3fr; }
.design-control-footer:has(span + button) { grid-template-columns: 1fr 1.3fr; align-items: center; }
.design-control-footer :deep(button) { min-height: 2.4rem; height: auto; padding: .45rem; font-size: .875rem; white-space: normal; }
.design-footer-hint { color: hsl(var(--muted-foreground)); font-size: .75rem; line-height: 1.4; }
.design-fixture-model-picker { display: grid; gap: .4rem; margin-top: .4rem; }
.design-fixture-model-label { color: hsl(var(--muted-foreground)); font-size: .75rem; }
.design-fixture-model-hint { color: hsl(var(--muted-foreground)); font-size: .75rem; }
.design-fixture-model-select { width: 100%; }
.design-fixture-group-label { padding: .3rem .55rem .15rem; color: hsl(var(--muted-foreground)); font-size: .75rem; font-weight: 600; }
.design-fixture-option { display: flex; align-items: center; gap: .65rem; min-height: 3.75rem; }
.design-fixture-selected-value { display: flex; width: 100%; min-width: 0; align-items: center; gap: .45rem; overflow: hidden; }
.design-fixture-selected-value > span { display: grid; min-width: 0; gap: 0; line-height: 1.1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.design-fixture-selected-value small { display: block; color: hsl(var(--muted-foreground)); font-size: .75rem; line-height: 1.1; }
.design-fixture-selected-value .design-fixture-thumb { width: 1.8rem; height: 2.25rem; }
.design-fixture-option > span { display: grid; gap: .1rem; }
.design-fixture-option small { display: block; color: hsl(var(--muted-foreground)); font-size: .75rem; }
.design-fixture-thumb { width: 3rem; height: 3rem; border-radius: .35rem; object-fit: cover; border: 1px solid hsl(var(--border)); background: hsl(var(--muted)); flex-shrink: 0; }
.design-fixture-over-limit { color: hsl(var(--destructive)); font-size: .875rem; font-weight: 600; }
@media (max-width: 800px) {
  .design-control-section :deep(input), .design-control-section :deep(.design-select-trigger) { height: 2.75rem; font-size: 1rem; }
  .design-brief-section :deep(textarea) { font-size: 1rem; }
  .design-control-panel { flex: 1; }
  .design-control-footer :deep(button) { min-height: 2.75rem; }
}
</style>
