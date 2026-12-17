<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Plus, Trash2 } from 'lucide-vue-next'
import type { LayoutArch, LayoutBrief, LayoutEntity, LayoutEntityKind } from './types'
import type { Fs62FixtureModel } from '@/services/api/fs62-bom'
import { ARCH_MODULE_MM, ARCH_OFFSET_STEP_MM, archFits, archReachOptions, inwardArchSide, outOfBoundsArchWalls, wallFrame } from './arch-geometry'
import Button from '@/components/ui/button/Button.vue'
import Input from '@/components/ui/input/Input.vue'
import Textarea from '@/components/ui/textarea/Textarea.vue'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'

const props = defineProps<{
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
  hasRender?: boolean
  fixtureModels?: Fs62FixtureModel[]
  fixtureModelsState?: 'loading' | 'ready' | 'unavailable'
}>()

const emit = defineEmits<{
  'update:width': [value: number]
  'update:depth': [value: number]
  'update:height': [value: number]
  'update:wings': [value: 'both' | 'left' | 'right' | 'none']
  'update:stations': [value: number]
  'update:activeTab': [value: 'layout' | 'art']
  'update:brief': [value: LayoutBrief]
  addTopArch: [wallId: string, arch: LayoutArch]
  add: [kind: LayoutEntityKind, options: { name: string; depth?: number; height?: number; bare?: boolean; angle?: number; fixtureKind?: LayoutEntity['fixtureKind'] }]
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
const fixtureEntities = computed(() => props.entities.filter(entity => entity.kind === 'fixture' || entity.kind === 'door'))
const selectedFixtureModel = computed(() => props.fixtureModels?.find(model => model.id === props.selected?.modelId))
const selectedFixtureKind = computed(() => props.selected?.fixtureKind ?? selectedFixtureModel.value?.kind)
const compatibleFixtureModels = computed(() => props.fixtureModels?.filter(model => !selectedFixtureKind.value || model.kind === selectedFixtureKind.value) ?? [])
const selectedModelOverLimit = computed(() => Boolean(selectedFixtureModel.value && selectedFixtureModel.value.height + 15 > props.height * 1000))
const artEntryError = ref('')
const selectedName = computed(() => props.selected?.name || '未选择模块')
const doorHeight = ref(2480)
const wallOrientation = ref<'horizontal' | 'vertical'>('horizontal')
const reviewAcknowledged = ref(false)
const archSpan = ref(496)
const archReach = ref(1984)
const archOffset = ref(0)
const wallModules = [
  { name: '标准布画面墙', depth: 62 },
  { name: '厚展示墙', depth: 434 },
  { name: '裸框隔断', depth: 62, bare: true },
]
const fixtureModules = [
  { name: '展柜', fixtureKind: 'display' }, { name: '接待台', fixtureKind: 'counter' },
  { name: '洽谈桌椅', fixtureKind: 'meeting' }, { name: '通用家具', fixtureKind: 'other' },
] as const
const selectedAngle = computed(() => Math.abs(props.selected?.angle ?? (props.selected && props.selected.width < props.selected.depth ? 90 : 0)))
const widthMm = computed(() => Math.round(props.width * 1000))
const depthMm = computed(() => Math.round(props.depth * 1000))
const wallLength = computed(() => (selectedAngle.value === 90 ? props.selected?.depth : props.selected?.width) ?? 0)
const archHostLength = computed(() => props.selected ? wallFrame(props.selected, depthMm.value).length : 0)
const wallLengthOptions = computed(() => {
  const maxLength = Math.floor((selectedAngle.value === 90 ? props.depth : props.width) * 1000 / 496) * 496
  const options = Array.from({ length: Math.floor(maxLength / 496) }, (_, index) => (index + 1) * 496)
  return options
})
const wallThicknessOptions = computed(() => {
  const options = [62, 434, 620, 1116]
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
  const angle = Math.abs(entity.angle ?? (entity.width < entity.depth ? 90 : 0))
  const vertical = angle === 90
  const length = vertical ? entity.depth : entity.width
  const thickness = vertical ? entity.width : entity.depth
  const right = entity.x + entity.width
  const bottom = entity.y + entity.depth

  if (![entity.x, entity.y, entity.width, entity.depth].every(Number.isFinite)
    || ![entity.x, entity.y, entity.width, entity.depth].every(Number.isInteger)
    || entity.width <= 0 || entity.depth <= 0) return '请填写有效的整数毫米位置和尺寸。'
  if (entity.x < 0 || entity.y < 0 || right > widthMm.value || bottom > depthMm.value) return '构件超出展位边界，请调整位置或尺寸后再确认。'
  if (entity.kind === 'wall' && (![0, 90].includes(angle) || length < 496 || length % 496 !== 0 || ![62, 434, 620, 1116].includes(thickness))) return '墙体方向须为水平或垂直，墙长须为 496 mm 模数，墙厚须符合 FS62 规格。'
  if (entity.kind === 'column' && (entity.width !== 62 || entity.depth !== 62)) return '立柱尺寸须为 62 × 62 mm。'
  if (entity.kind === 'door' && (entity.width !== 992 || ![2480, 2418, 1984, 2976].includes(entity.height ?? 2480))) return '成品门须为 992 mm 宽，并使用标准门高。'
  if (entity.kind === 'wall' && outOfBoundsArchWalls([entity], widthMm.value, depthMm.value).length) return '顶部造型超出可用范围或不符合 FS62 模数，请调整后再确认。'
  return ''
})
watch(() => {
  const entity = props.selected
  return entity && [entity.id, entity.kind, entity.x, entity.y, entity.width, entity.depth, entity.height, entity.angle, widthMm.value, depthMm.value, JSON.stringify(entity.arches)]
}, () => { reviewAcknowledged.value = false })
watch([selectedModelOverLimit, () => props.selected?.id], () => { artEntryError.value = '' })

function enterArtDesign() {
  if (selectedModelOverLimit.value) {
    artEntryError.value = '请更换符合限高的展具型号或提高场馆限高，再进入画面设计。'
    return
  }
  artEntryError.value = ''
  emit('update:activeTab', 'art')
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
  if (!wall || (wall.arches?.length ?? 0) >= 12) return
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
  <section class="fs62-control-panel" aria-label="平面布局设置">
    <header class="fs62-control-header">
      <h2><span class="fs62-control-icon">☷</span> 方案微调</h2>
      <Tabs :model-value="activeTab" class="fs62-control-tabs" @update:model-value="emit('update:activeTab', $event as 'layout' | 'art')">
        <TabsList>
          <TabsTrigger value="layout" @click="emit('update:activeTab', 'layout')">布局设置</TabsTrigger>
          <TabsTrigger value="art" @click="emit('update:activeTab', 'art')">画面设置</TabsTrigger>
        </TabsList>
      </Tabs>
    </header>

    <div class="fs62-control-scroll">
      <template v-if="activeTab === 'layout'">
        <section class="fs62-control-section">
          <h3>展台尺寸</h3>
          <label>正面宽
            <Select :model-value="String(width)" @update:model-value="emit('update:width', Number($event))">
              <SelectTrigger class="fs62-select-trigger"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem v-for="size in [3, 4, 5, 6]" :key="size" :value="String(size)">{{ size }} 米</SelectItem></SelectContent>
            </Select>
          </label>
          <label>展位进深
            <Select :model-value="String(depth)" @update:model-value="emit('update:depth', Number($event))">
              <SelectTrigger class="fs62-select-trigger"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem v-for="size in [3, 4]" :key="size" :value="String(size)">{{ size }} 米</SelectItem></SelectContent>
            </Select>
          </label>
          <label>场馆限高
            <span class="fs62-input-unit"><Input :model-value="Math.round(height * 1000)" type="number" min="2400" max="6000" step="50" @change="emit('update:height', Number(($event.target as HTMLInputElement).value) / 1000)" /><small>mm</small></span>
          </label>
          <p v-if="heightMm" class="fs62-control-hint">搭建含地面总高 {{ heightMm }} mm</p>
        </section>

        <section class="fs62-control-section">
          <h3>墙体与入口</h3>
          <div class="fs62-pill-grid">
            <Button v-for="option in [{ value: 'both', label: '左右都有' }, { value: 'left', label: '仅左侧' }, { value: 'right', label: '仅右侧' }, { value: 'none', label: '仅后墙' }]" :key="option.value" type="button" variant="outline" :class="['fs62-option-button', wings === option.value && 'active']" @click="emit('update:wings', option.value as typeof wings)">{{ option.label }}</Button>
          </div>
        </section>

        <section class="fs62-control-section">
          <h3>墙体构件 <span>{{ wallEntities.length }}</span></h3>
          <div class="fs62-wall-orientation" role="group" aria-label="新墙体方向">
            <span>新增方向</span>
            <Button v-for="option in [{ value: 'horizontal', label: '水平' }, { value: 'vertical', label: '垂直' }]" :key="option.value" type="button" variant="outline" :aria-pressed="wallOrientation === option.value" @click="wallOrientation = option.value as 'horizontal' | 'vertical'">{{ option.label }}</Button>
          </div>
          <div class="fs62-component-list">
            <Button v-for="entity in wallEntities" :key="entity.id" type="button" variant="ghost" :class="['fs62-component-row', selected?.id === entity.id && 'active']" @click="emit('select', entity.id)">
              <i :class="entity.kind === 'column' ? 'column' : 'wall'" />
              <span><strong>{{ entity.name }}</strong><small>{{ entity.sku || 'FS62 模块' }}</small></span><b>＋</b>
            </Button>
          </div>
          <div class="fs62-module-grid">
            <Button v-for="module in wallModules" :key="module.name" type="button" variant="outline" class="fs62-module-button" @click="emit('add', 'wall', { ...module, angle: wallOrientation === 'vertical' ? 90 : 0 })">{{ module.name }} ＋</Button>
            <Button type="button" variant="outline" class="fs62-module-button" @click="emit('add', 'column', { name: '62 立柱' })">62 立柱 ＋</Button>
          </div>
        </section>

        <section class="fs62-control-section">
          <h3>门模块</h3>
          <label>成品门尺寸<Select :model-value="String(doorHeight)" @update:model-value="doorHeight = Number($event)"><SelectTrigger class="fs62-select-trigger"><SelectValue /></SelectTrigger><SelectContent><SelectItem v-for="size in [2480, 2418, 1984, 2976]" :key="size" :value="String(size)">992 × {{ size }} mm</SelectItem></SelectContent></Select></label>
          <Button type="button" variant="outline" @click="emit('add', 'door', { name: '成品门', height: doorHeight })"><Plus class="size-4" /> 添加成品门</Button>
        </section>

        <section class="fs62-control-section">
          <h3>功能模块 <span>{{ fixtureEntities.length }}</span></h3>
          <div class="fs62-module-grid">
            <Button v-for="module in fixtureModules" :key="module.name" type="button" variant="outline" class="fs62-module-button" @click="emit('add', 'fixture', module)">{{ module.name }} ＋</Button>
          </div>
        </section>

        <section v-if="brief" class="fs62-control-section" aria-label="顶部造型">
          <h3>顶部造型</h3>
          <Button v-for="wall in invalidArchWalls" :key="wall.id" type="button" variant="link" class="fs62-outline-button fs62-control-error" @click="emit('select', wall.id)">
            {{ wall.name }}：顶部造型超出可用范围，点击调整
          </Button>
          <label>依附墙体
            <Select :model-value="archHost?.id" :disabled="!archHosts.length" @update:model-value="archHostId = String($event)">
              <SelectTrigger class="fs62-select-trigger" aria-label="依附墙体"><SelectValue placeholder="暂无可用墙体" /></SelectTrigger>
              <SelectContent><SelectItem v-for="wall in archHosts" :key="wall.id" :value="wall.id">{{ wall.name }}{{ wall.unconfirmed ? '（尺寸待核）' : '' }}</SelectItem></SelectContent>
            </Select>
          </label>
          <Button v-if="archHost?.arches?.length" type="button" variant="outline" class="fs62-outline-button" @click="emit('select', archHost.id)">编辑此墙的顶部造型（{{ archHost.arches.length }}）</Button>
          <Button type="button" variant="outline" class="fs62-component-row fs62-top-arch-button" :disabled="!nextTopArch" @click="addTopArch">
            <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 7h10a7 7 0 0 1 7 7v7M3 3v8" /></svg>
            <span><strong>添加顶部拱形</strong><small>平顶伸出，圆角转向落地立板</small></span>
            <Plus class="size-4" aria-hidden="true" />
          </Button>
          <p v-if="!archHost" class="fs62-control-hint">请先添加墙体或确认识别墙体的尺寸。</p>
          <p v-else-if="archHost.unconfirmed" class="fs62-control-hint">可先把顶部造型挂到待核墙体；确认墙体尺寸后才会纳入清单。</p>
          <p v-else-if="!nextTopArch" class="fs62-control-hint">当前墙体没有可用的拱形位置，请选择另一道墙体。</p>
        </section>

        <section v-if="selected" class="fs62-control-section fs62-selected-section">
           <div class="fs62-selected-heading"><h3>已选模块</h3><Button type="button" variant="ghost" size="icon" :aria-label="selectedArchIndex === undefined ? '删除模块' : '删除选中的顶部造型'" @click="emit('removeSelected')"><Trash2 class="size-4" /></Button></div>
          <strong>{{ selectedName }}</strong>
          <div v-if="selected.unconfirmed" class="fs62-confirm-review">
            <p class="fs62-control-error">请核对构件位置、尺寸和结构规格；确认后将纳入清单及框架图。</p>
            <label class="fs62-review-acknowledgement"><input v-model="reviewAcknowledged" type="checkbox">我已核对构件位置、尺寸和规格</label>
            <Button type="button" variant="destructive" class="fs62-confirm-button" :disabled="Boolean(confirmationError) || !reviewAcknowledged" :aria-describedby="confirmationError ? 'fs62-confirm-error' : undefined" @click="emit('updateSelected', { unconfirmed: false })">确认构件信息并纳入清单</Button>
            <p v-if="confirmationError" id="fs62-confirm-error" class="fs62-control-error" role="alert">{{ confirmationError }}</p>
          </div>
          <div class="fs62-selected-grid">
            <label>X <Input :model-value="Math.round(selected.x)" type="number" @change="emit('updateSelected', { x: Number(($event.target as HTMLInputElement).value) })" /></label>
            <label>Y <Input :model-value="Math.round(selected.y)" type="number" @change="emit('updateSelected', { y: Number(($event.target as HTMLInputElement).value) })" /></label>
            <template v-if="selected.kind === 'wall'">
              <label class="fs62-wall-dimension">长度
                <Select :model-value="String(wallLength)" @update:model-value="updateWallLength(Number($event))">
                  <SelectTrigger class="fs62-select-trigger"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem v-for="size in wallLengthOptions" :key="size" :value="String(size)">{{ size }} mm</SelectItem></SelectContent>
                </Select>
              </label>
              <label class="fs62-wall-dimension">厚度
                <Select :model-value="String(Math.round(selectedAngle === 90 ? selected.width : selected.depth))" @update:model-value="updateWallThickness(Number($event))">
                  <SelectTrigger class="fs62-select-trigger"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem v-for="size in wallThicknessOptions" :key="size" :value="String(size)">{{ size === 62 ? '62 mm（单排）' : `${size - 124} mm 端框 · 外厚 ${size} mm` }}</SelectItem></SelectContent>
                </Select>
              </label>
            </template>
            <template v-else>
            <label>宽 <Input :model-value="Math.round(selected.width)" type="number" :disabled="Boolean(selected.modelId)" @change="emit('updateSelected', { width: Number(($event.target as HTMLInputElement).value) })" /></label>
            <label>深 <Input :model-value="Math.round(selected.depth)" type="number" :disabled="Boolean(selected.modelId)" @change="emit('updateSelected', { depth: Number(($event.target as HTMLInputElement).value) })" /></label>
            </template>
          </div>
          <!-- 展具模型选择器 -->
          <div v-if="selected.kind === 'fixture'" class="fs62-fixture-model-picker">
            <span class="fs62-fixture-model-label">展具模型</span>
            <div v-if="fixtureModelsState === 'loading'" class="fs62-fixture-model-hint">正在读取展具模型…</div>
            <div v-else-if="!fixtureModels?.length" class="fs62-fixture-model-hint">展具模型库暂不可用，将使用默认示意方块。</div>
            <template v-else>
              <Select
                :model-value="selected.modelId ?? '__default__'"
                @update:model-value="(val: string) => {
                  const m = val !== '__default__' ? fixtureModels?.find(x => x.id === val) : undefined
                  emit('updateSelected', { modelId: m?.id, ...(m ? { fixtureKind: m.kind, width: m.width, depth: m.depth, height: m.height } : {}) })
                }"
              >
                <SelectTrigger class="fs62-select-trigger fs62-fixture-model-select">
                  <SelectValue placeholder="默认示意方块">
                    <span v-if="selectedFixtureModel" class="fs62-fixture-selected-value">
                      <img v-if="selectedFixtureModel.thumbnail" :src="selectedFixtureModel.thumbnail" class="fs62-fixture-thumb fs62-fixture-thumb--selected" alt="" loading="lazy">
                      <span>{{ selectedFixtureModel.name }}<small>{{ selectedFixtureModel.width }} × {{ selectedFixtureModel.depth }} × {{ selectedFixtureModel.height }} mm</small></span>
                    </span>
                    <span v-else>默认示意方块</span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__default__">默认示意方块</SelectItem>
                  <template v-for="group in ['公司展具', '通用展具']" :key="group">
                    <template v-if="compatibleFixtureModels.filter(m => m.group === group).length">
                      <div class="fs62-fixture-group-label">{{ group }}</div>
                      <SelectItem
                        v-for="m in compatibleFixtureModels.filter(x => x.group === group)"
                        :key="m.id"
                        :value="m.id"
                        :text-value="m.name"
                      >
                        <span class="fs62-fixture-option">
                          <img v-if="m.thumbnail" :src="m.thumbnail" class="fs62-fixture-thumb" alt="" loading="lazy">
                          <span>{{ m.name }}<small>{{ m.width }} × {{ m.depth }} × {{ m.height }} mm</small><small :class="{ 'fs62-fixture-over-limit': m.height + 15 > height * 1000 }">{{ m.height + 15 > height * 1000 ? '超出当前限高' : '符合当前限高' }}</small></span>
                        </span>
                      </SelectItem>
                    </template>
                  </template>
                </SelectContent>
              </Select>
              <p v-if="selectedModelOverLimit" class="fs62-fixture-over-limit" role="status">当前型号超出展台限高，请更换型号或调整场馆限高。</p>
              <p v-if="(selected as LayoutEntity).modelId" class="fs62-control-hint">
                {{ [fixtureModels?.find(m => m.id === (selected as LayoutEntity).modelId)?.publisher, fixtureModels?.find(m => m.id === (selected as LayoutEntity).modelId)?.license].filter(Boolean).join(' · ') }}
              </p>
              <p v-else class="fs62-control-hint">默认示意方块，可自由调整宽度和深度。</p>
            </template>
          </div>
          <Button v-if="selected.kind === 'wall'" type="button" variant="outline" class="fs62-outline-button mt-2" @click="emit('updateSelected', { angle: selectedAngle === 90 ? 0 : 90, width: selected.depth, depth: selected.width })">旋转墙体 90°</Button>
          <Accordion v-if="selected.kind === 'wall'" v-model="openArches" type="single" collapsible class="fs62-arches-accordion">
            <AccordionItem value="arches" class="fs62-arches-item">
              <AccordionTrigger class="fs62-arches-trigger">单端拱带（{{ selected.arches?.length ?? 0 }}）</AccordionTrigger>
              <AccordionContent class="fs62-arches-content">
            <p v-if="selected.unconfirmed && selected.arches?.length" class="fs62-control-hint">可编辑已绑定到此墙的顶部造型；确认墙体信息后才会纳入物料清单。</p>
            <div class="fs62-arches-dimensions" style="display: flex; flex-direction: column">
              <label>带宽<Select :model-value="String(archSpan)" @update:model-value="archSpan = Number($event)"><SelectTrigger class="fs62-select-trigger"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="496">496 mm</SelectItem><SelectItem value="992">992 mm</SelectItem></SelectContent></Select></label>
              <label>进深<Select :model-value="String(archReach)" @update:model-value="archReach = Number($event)"><SelectTrigger class="fs62-select-trigger"><SelectValue :placeholder="`${archReach} mm`" /></SelectTrigger><SelectContent><SelectItem v-for="size in reachOptions(selected, newArch)" :key="size" :value="String(size)">{{ size }} mm</SelectItem></SelectContent></Select></label>
              <label class="col-span-2">距墙起点（mm）<Input v-model.number="archOffset" type="number" min="0" :max="Math.max(0, archHostLength - archSpan)" :step="ARCH_OFFSET_STEP_MM" /></label>
            </div>
            <Button type="button" variant="outline" class="fs62-outline-button mt-2" :disabled="!canAddArch" @click="addArch"><Plus class="size-4" /> 添加单端拱带</Button>
            <div v-if="selected.arches?.length" class="fs62-arch-list">
              <div v-for="(arch, index) in selected.arches" :key="index" class="fs62-arch-editor" :class="{ 'is-selected': selectedArchIndex === index }">
                <div class="fs62-arch-editor-heading"><strong>顶部造型 {{ index + 1 }}</strong><Button type="button" variant="ghost" size="icon" class="size-7" :aria-label="`移除拱带 ${index + 1}`" @click="emit('updateSelected', { arches: selected.arches.filter((_, i) => i !== index) })"><Trash2 class="size-4" /></Button></div>
                <label>带宽<Select :model-value="String(arch.span)" @update:model-value="updateArch(index, { span: Number($event) })"><SelectTrigger class="fs62-select-trigger"><SelectValue /></SelectTrigger><SelectContent><SelectItem v-for="span in [496, 992]" :key="span" :value="String(span)" :disabled="!archFits(selected, { ...arch, span }, widthMm, depthMm)">{{ span }} mm</SelectItem></SelectContent></Select></label>
                <label>伸出深度<Select :model-value="String(arch.reach)" @update:model-value="updateArch(index, { reach: Number($event) })"><SelectTrigger class="fs62-select-trigger"><SelectValue v-if="reachOptions(selected, arch).includes(arch.reach)" /><span v-else>{{ arch.reach }} mm（超出可用范围）</span></SelectTrigger><SelectContent><SelectItem v-for="size in reachOptions(selected, arch)" :key="size" :value="String(size)">{{ size }} mm</SelectItem></SelectContent></Select></label>
                <label>沿墙偏移<Input :model-value="arch.offset" type="number" min="0" :max="Math.max(0, archHostLength - arch.span)" :step="ARCH_OFFSET_STEP_MM" @change="editArchOffset(index, arch, $event)" /></label>
                <label>伸出方向<Select :model-value="String(arch.side ?? inwardSide(selected))" @update:model-value="editArchSide(selected, index, arch, Number($event) as -1 | 1)"><SelectTrigger class="fs62-select-trigger"><SelectValue /></SelectTrigger><SelectContent><SelectItem :value="String(inwardSide(selected))" :disabled="!reachOptions(selected, { ...arch, side: inwardSide(selected) }).length">向展位内</SelectItem><SelectItem :value="String(-inwardSide(selected))" :disabled="!reachOptions(selected, { ...arch, side: inwardSide(selected) === 1 ? -1 : 1 }).length">向展位外</SelectItem></SelectContent></Select></label>
              </div>
            </div>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </section>

        <section v-if="brief" class="fs62-control-section fs62-brief-section" aria-label="主题与装饰">
          <h3>主题与装饰</h3>
          <label>展示主题
            <Input :model-value="brief.theme" maxlength="80" placeholder="例如 新品体验展" @update:model-value="emit('update:brief', { ...brief, theme: String($event) })" />
          </label>
          <label>装饰与效果要求
            <Textarea :model-value="brief.decor" maxlength="800" rows="4" placeholder="例如 主色、墙面画面、灯光和软装" @update:model-value="emit('update:brief', { ...brief, decor: String($event) })" />
          </label>
        </section>
      </template>

      <section v-else class="fs62-control-section fs62-art-placeholder">
        <slot name="art">
          <h3>墙面画面</h3>
          <p>进入画面设置后，可为后墙、侧墙逐面选择模板并调整品牌色。</p>
          <Button type="button" variant="outline" class="fs62-outline-button" @click="emit('update:activeTab', 'layout')">返回布局设置</Button>
        </slot>
      </section>
    </div>

    <footer class="fs62-control-footer">
      <template v-if="activeTab === 'layout'">
        <p v-if="artEntryError" class="fs62-control-error" role="alert">{{ artEntryError }}</p>
        <span v-if="!hasWalls" class="fs62-footer-hint" aria-label="先添加墙体才能进入画面设计">先添加墙体</span>
        <Button type="button" :disabled="!hasWalls" @click="enterArtDesign">画面设计 →</Button>
      </template>
      <template v-else>
        <p v-if="invalidArchWalls.length" class="fs62-control-error">{{ invalidArchWalls.map(wall => wall.name).join('、') }}上的顶部造型超出展位边界，请在“布局设置”中调整。</p>
        <Button type="button" variant="outline" @click="emit('renderArtwork')">更新画面稿</Button>
        <Button type="button" :disabled="rendering || !hasWalls || invalidArchWalls.length > 0" @click="emit('generateRender')">{{ rendering ? '正在生成效果图…' : hasRender ? '更新效果图 →' : '生成效果图 →' }}</Button>
      </template>
    </footer>
  </section>
</template>

<style scoped>
.fs62-control-panel { display: flex; min-height: 0; flex-direction: column; height: 100%; background: hsl(var(--card)); }
.fs62-control-header { display: flex; align-items: center; justify-content: space-between; gap: .5rem; padding: 1rem; border-bottom: 1px solid hsl(var(--border)); }
.fs62-control-header h2 { margin: 0; font-size: 1rem; font-weight: 700; }
.fs62-control-icon { color: hsl(var(--primary)); font-size: 1.15rem; }
.fs62-control-tabs :deep([role="tablist"]) { gap: .2rem; padding: .2rem; border-radius: .55rem; background: hsl(var(--muted) / .7); }
.fs62-control-tabs :deep([role="tab"]) { padding: .4rem .65rem; font-size: .75rem; }
.fs62-control-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: .7rem; scrollbar-gutter: stable; }
.fs62-control-section { display: grid; gap: .55rem; margin-bottom: .65rem; padding: .75rem; border: 1px solid hsl(var(--border)); border-radius: .65rem; background: hsl(var(--card)); }
.fs62-control-section h3 { display: flex; justify-content: space-between; margin: 0; font-size: .9rem; }
.fs62-control-section h3 span { color: hsl(var(--muted-foreground)); font-size: .75rem; font-weight: 500; }
.fs62-control-section label { display: grid; grid-template-columns: 5rem 1fr; align-items: center; gap: .55rem; color: hsl(var(--muted-foreground)); font-size: .75rem; }
.fs62-control-section :deep(.fs62-select-trigger) { height: 2.15rem; padding: 0 .55rem; font-size: .8rem; }
.fs62-control-section :deep(input) { height: 2.15rem; padding: 0 .55rem; font-size: .8rem; }
.fs62-input-unit { display: flex; align-items: center; gap: .3rem; }
.fs62-input-unit small { color: hsl(var(--muted-foreground)); }
.fs62-control-hint { margin: 0; color: hsl(var(--muted-foreground)); font-size: .72rem; }
.fs62-control-error { grid-column: 1 / -1; margin: 0; color: hsl(var(--destructive)); font-size: .75rem; white-space: normal; }
.fs62-confirm-review { display: grid; gap: .55rem; margin-top: .65rem; padding: .75rem; border: 1px solid hsl(var(--destructive) / .45); border-radius: .65rem; background: hsl(var(--destructive) / .06); }
.fs62-review-acknowledgement { display: flex; align-items: flex-start; gap: .45rem; color: hsl(var(--foreground)); font-size: .75rem; line-height: 1.5; }
.fs62-review-acknowledgement input { width: 1rem; height: 1rem; margin-top: .12rem; flex: 0 0 auto; accent-color: hsl(var(--destructive)); }
.fs62-confirm-button { width: 100%; min-height: 2.65rem; font-weight: 700; }
.fs62-confirm-button:disabled { cursor: not-allowed; opacity: .5; }
.fs62-control-accordion { margin-bottom: .65rem; }
.fs62-accordion-trigger { justify-content: space-between; padding: 0; color: hsl(var(--primary)); font-size: .78rem; font-weight: 700; text-decoration: none; }
.fs62-accordion-content { padding-top: .5rem; }
.fs62-wall-orientation { display: flex; align-items: center; gap: .35rem; color: hsl(var(--muted-foreground)); font-size: .72rem; }
.fs62-wall-orientation span { margin-right: auto; }
.fs62-wall-orientation :deep(button) { min-width: 3.2rem; height: 1.8rem; padding: 0 .45rem; font-size: .72rem; }
.fs62-wall-orientation :deep(button[aria-pressed="true"]) { border-color: hsl(var(--primary)); background: hsl(var(--primary) / .1); color: hsl(var(--primary)); }
.fs62-pill-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: .35rem; }
.fs62-option-button { min-height: 2rem; height: auto; padding: .4rem; color: hsl(var(--muted-foreground)); font-size: .75rem; font-weight: 400; }
.fs62-option-button.active { border-color: hsl(var(--warning)); background: hsl(var(--warning) / .1); color: hsl(var(--foreground)); }
.fs62-module-button { min-height: 2rem; height: auto; padding: .4rem; white-space: normal; color: hsl(var(--muted-foreground)); font-size: .72rem; font-weight: 400; }
.fs62-component-list { display: grid; gap: .3rem; }
.fs62-component-row { display: flex; height: auto; align-items: center; gap: .55rem; padding: .4rem; border-radius: .4rem; text-align: left; }
.fs62-component-row:hover,.fs62-component-row.active { background: hsl(var(--muted) / .65); }
.fs62-component-row i { width: 1.55rem; height: .8rem; border-radius: .2rem; background: hsl(var(--foreground) / .7); }
.fs62-component-row i.column { background: hsl(var(--primary) / .7); }
.fs62-component-row span { display: grid; flex: 1; gap: .1rem; min-width: 0; }
.fs62-component-row strong { overflow: hidden; font-size: .76rem; text-overflow: ellipsis; white-space: nowrap; }
.fs62-component-row small { color: hsl(var(--muted-foreground)); font-size: .67rem; }
.fs62-component-row b { color: hsl(var(--muted-foreground)); font-size: 1rem; }
.fs62-top-arch-button { min-height: 2.7rem; padding: .45rem .55rem; }
.fs62-top-arch-button svg { color: hsl(var(--primary)); }
.fs62-top-arch-button small { white-space: normal; }
.fs62-brief-section label { grid-template-columns: minmax(0, 1fr); gap: .35rem; }
.fs62-brief-section :deep(textarea) { padding: .45rem .55rem; font-size: .8rem; resize: vertical; }
.fs62-outline-button { height: auto; min-height: 2.1rem; padding: .45rem .65rem; font-size: .76rem; }
.fs62-module-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: .35rem; }
.fs62-module-grid :deep(button:nth-child(1)) { background: hsl(var(--muted)); }
.fs62-module-grid :deep(button:nth-child(2)) { background: hsl(var(--muted) / .75); }
.fs62-module-grid :deep(button:nth-child(3)) { background: hsl(var(--muted) / .55); }
.fs62-selected-heading { display: flex; align-items: center; justify-content: space-between; }
.fs62-selected-heading h3 { margin: 0; }
.fs62-selected-heading :deep(button) { color: hsl(var(--destructive)); }
.fs62-selected-section > strong { font-size: .8rem; }
.fs62-selected-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: .4rem; }
.fs62-selected-grid label { display: grid; grid-template-columns: 1rem 1fr; gap: .25rem; font-size: .7rem; }
.fs62-selected-grid :deep(input) { height: 2rem; padding: 0 .45rem; }
.fs62-wall-dimension { grid-column: 1 / -1; grid-template-columns: 5rem minmax(0, 1fr) !important; }
.fs62-wall-dimension :deep([role="combobox"]) { width: 100%; min-width: 0; }
.fs62-arches-accordion { width: 100%; margin-top: .5rem; }
.fs62-arches-item { border: 0; }
.fs62-arches-trigger { padding: .4rem 0; text-align: left; }
.fs62-arches-content { padding-bottom: 0; }
.fs62-arches-dimensions { gap: .5rem; margin-top: .5rem; }
.fs62-arches-dimensions > label { width: 100%; }
.fs62-arch-list { display: grid; gap: .45rem; margin-top: .65rem; }
.fs62-arch-editor { display: grid; gap: .4rem; padding: .55rem; border: 1px solid hsl(var(--border)); border-radius: .45rem; }
.fs62-arch-editor.is-selected { border-color: hsl(var(--primary)); }
.fs62-arch-editor-heading { display: flex; align-items: center; justify-content: space-between; font-size: .75rem; }
.fs62-arch-editor > label { grid-template-columns: 5rem minmax(0, 1fr) !important; }
.fs62-art-placeholder p { margin: 0; color: hsl(var(--muted-foreground)); font-size: .78rem; line-height: 1.7; }
.fs62-control-footer { display: grid; grid-template-columns: 1fr; gap: .45rem; padding: .7rem; border-top: 1px solid hsl(var(--border)); }
.fs62-control-footer:has(button + button) { grid-template-columns: 1fr 1.3fr; }
.fs62-control-footer:has(span + button) { grid-template-columns: 1fr 1.3fr; align-items: center; }
.fs62-control-footer :deep(button) { min-height: 2.4rem; height: auto; padding: .45rem; font-size: .72rem; white-space: normal; }
.fs62-footer-hint { color: hsl(var(--muted-foreground)); font-size: .7rem; line-height: 1.4; }
.fs62-fixture-model-picker { display: grid; gap: .4rem; margin-top: .4rem; }
.fs62-fixture-model-label { color: hsl(var(--muted-foreground)); font-size: .72rem; }
.fs62-fixture-model-hint { color: hsl(var(--muted-foreground)); font-size: .72rem; }
.fs62-fixture-model-select { width: 100%; }
.fs62-fixture-group-label { padding: .3rem .55rem .15rem; color: hsl(var(--muted-foreground)); font-size: .68rem; font-weight: 600; }
.fs62-fixture-option { display: flex; align-items: center; gap: .65rem; min-height: 3.75rem; }
.fs62-fixture-selected-value { display: flex; width: 100%; min-width: 0; align-items: center; gap: .45rem; overflow: hidden; }
.fs62-fixture-selected-value > span { display: grid; min-width: 0; gap: 0; line-height: 1.1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fs62-fixture-selected-value small { display: block; color: hsl(var(--muted-foreground)); font-size: .65rem; line-height: 1.1; }
.fs62-fixture-selected-value .fs62-fixture-thumb { width: 1.8rem; height: 1.8rem; }
.fs62-fixture-option > span { display: grid; gap: .1rem; }
.fs62-fixture-option small { display: block; color: hsl(var(--muted-foreground)); font-size: .67rem; }
.fs62-fixture-thumb { width: 3rem; height: 3rem; border-radius: .35rem; object-fit: cover; border: 1px solid hsl(var(--border)); background: hsl(var(--muted)); flex-shrink: 0; }
.fs62-fixture-over-limit { color: hsl(var(--destructive)); font-size: .67rem; font-weight: 600; }
@media (max-width: 800px) { .fs62-control-panel { height: auto; } .fs62-control-scroll { flex: none; overflow-y: visible; } .fs62-control-footer { grid-template-columns: 1fr; } }
</style>
