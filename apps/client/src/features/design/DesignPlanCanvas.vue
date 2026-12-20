<script setup lang="ts">
import { computed, ref } from 'vue'
import type { LayoutArch, LayoutEntity } from './types'
import { PRODUCT_NAME, ARCH_MODULE_MM, ARCH_OFFSET_STEP_MM, archFits, archFrame, archReachOptions } from './product-system'
import { positionIsClear, resolveEntityPosition, WALL_SNAP_MM } from './placement-geometry'

const props = withDefaults(defineProps<{
  widthMm: number
  depthMm: number
  entities: LayoutEntity[]
  selectedId: string | null
  entrance: 'bottom' | 'top' | 'left' | 'right' | 'unknown'
  selectedArch?: { wallId: string; index: number } | null
  zoom?: number
}>(), { zoom: 1 })

const emit = defineEmits<{
  select: [id: string]
  move: [payload: { id: string; x: number; y: number }]
  resizeWall: [payload: { id: string; x: number; y: number; width: number; depth: number }]
  selectArch: [payload: { wallId: string; index: number }]
  updateArch: [payload: { wallId: string; index: number; patch: { offset?: number; span?: number; reach?: number } }]
}>()

const viewBox = { width: 1000, height: 600 }
const WALL_MODULE_MM = ARCH_MODULE_MM
const board = computed(() => {
  const maxWidth = 820
  const maxHeight = 440
  const scale = Math.min(maxWidth / props.widthMm, maxHeight / props.depthMm) * props.zoom
  const width = props.widthMm * scale
  const height = props.depthMm * scale
  return { x: (viewBox.width - width) / 2, y: 70 + (maxHeight - height) / 2, width, height, scale }
})
const gridX = computed(() => Array.from({ length: Math.floor(props.widthMm / 500) + 1 }, (_, index) => index * 500))
const gridY = computed(() => Array.from({ length: Math.floor(props.depthMm / 500) + 1 }, (_, index) => index * 500))
const dragging = ref<{ id: string; dx: number; dy: number } | null>(null)
const pointerFocused = ref(false)
const archGesture = ref<{ wallId: string; index: number; field: 'offset' | 'span' | 'reach'; x: number; y: number; initial: number; pointerId: number } | null>(null)
const resizingWall = ref<{ id: string; vertical: boolean; fixed: number; thickness: number } | null>(null)
const entranceLabel = computed(() => props.entrance === 'top' ? '↓ 主入口' : props.entrance === 'left' ? '→ 主入口' : props.entrance === 'right' ? '← 主入口' : '↑ 主入口')

function xToScreen(value: number) { return board.value.x + value * board.value.scale }
function yToScreen(value: number) { return board.value.y + (props.depthMm - value) * board.value.scale }
function entityY(entity: LayoutEntity) { return board.value.y + (props.depthMm - entity.y - entity.depth) * board.value.scale }
function entityHeight(entity: LayoutEntity) { return entity.depth * board.value.scale }

const canvasArches = computed(() => props.entities.flatMap(wall => (wall.arches ?? []).map((arch, index) => {
  const frame = archFrame(wall, arch, props.widthMm, props.depthMm)
  const mount = frame.mount(arch.offset)
  return {
    wall, index,
    transform: `translate(${xToScreen(mount.x)}, ${board.value.y + mount.y * board.value.scale}) rotate(${frame.angle}) scale(1, ${frame.side})`,
    span: arch.span * board.value.scale,
    reach: arch.reach * board.value.scale,
    vertical: Math.abs(frame.angle) === 90,
    diagonal: frame.angle !== 0 && Math.abs(frame.angle) !== 90,
    selected: props.selectedArch?.wallId === wall.id && props.selectedArch.index === index,
  }
})))

function pointerToMm(event: PointerEvent) {
  const target = event.currentTarget as SVGElement
  const svg = target.ownerSVGElement ?? target as SVGSVGElement
  const matrix = svg.getScreenCTM()
  if (!matrix) return null
  const pointer = svg.createSVGPoint()
  pointer.x = event.clientX
  pointer.y = event.clientY
  const local = pointer.matrixTransform(matrix.inverse())
  return {
    x: (local.x - board.value.x) / board.value.scale,
    y: props.depthMm - (local.y - board.value.y) / board.value.scale,
  }
}

function startDrag(entity: LayoutEntity, event: PointerEvent) {
  emit('select', entity.id)
  const target = event.currentTarget as SVGElement
  const svg = target.ownerSVGElement
  svg?.focus({ preventScroll: true })
  if (!entity.movable) return
  const point = pointerToMm(event)
  if (!point) return
  dragging.value = { id: entity.id, dx: point.x - entity.x, dy: point.y - entity.y }
  svg?.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function moveEntity(event: PointerEvent) {
  if (archGesture.value) {
    updateArchGesture(event)
    return
  }
  if (resizingWall.value) {
    resizeWall(event)
    return
  }
  if (!dragging.value) return
  const entity = props.entities.find(item => item.id === dragging.value?.id)
  if (!entity) return
  const point = pointerToMm(event)
  if (!point) return
  const x = Math.max(0, Math.min(props.widthMm - entity.width, point.x - dragging.value.dx))
  const y = Math.max(0, Math.min(props.depthMm - entity.depth, point.y - dragging.value.dy))
  const snappedX = Math.max(0, Math.min(props.widthMm - entity.width, Math.round(x / 10) * 10))
  const snappedY = Math.max(0, Math.min(props.depthMm - entity.depth, Math.round(y / 10) * 10))
  const resolved = resolveEntityPosition(entity, snappedX, snappedY, props.entities, props.widthMm, props.depthMm)
  emit('move', { id: entity.id, ...resolved })
}

function selectArchByKeyboard(entity: LayoutEntity, index: number, event: KeyboardEvent) {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  emit('selectArch', { wallId: entity.id, index })
}

function startArchGesture(entity: LayoutEntity, index: number, field: 'offset' | 'span' | 'reach', event: PointerEvent) {
  if (event.button !== 0 || archGesture.value || dragging.value || resizingWall.value) return
  emit('selectArch', { wallId: entity.id, index })
  const arch = entity.arches?.[index]
  const point = pointerToMm(event)
  if (!arch || !point) return
  archGesture.value = { wallId: entity.id, index, field, ...point, initial: arch[field], pointerId: event.pointerId }
  const svg = (event.currentTarget as SVGElement).ownerSVGElement
  svg?.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function updateArchGesture(event: PointerEvent) {
  const gesture = archGesture.value
  if (!gesture || gesture.pointerId !== event.pointerId) return
  const wall = props.entities.find(entity => entity.id === gesture.wallId)
  const arch = wall?.arches?.[gesture.index]
  const point = pointerToMm(event)
  if (!wall || !arch || !point) return
  const { field, initial } = gesture
  const frame = archFrame(wall, arch, props.widthMm, props.depthMm)
  const axis = field === 'reach' ? frame.direction : frame.along
  const delta = (point.x - gesture.x) * axis.x - (point.y - gesture.y) * axis.y
  if (Math.abs(delta) < 1e-7 && arch[field] === initial) return
  const target = initial + delta
  const candidates = field === 'reach'
    ? archReachOptions(wall, arch, props.widthMm, props.depthMm)
    : (field === 'span' ? [ARCH_MODULE_MM, ARCH_MODULE_MM * 2]
      : Array.from({ length: Math.max(0, 1 + Math.floor((frame.length - arch.span) / ARCH_OFFSET_STEP_MM)) }, (_, i) => i * ARCH_OFFSET_STEP_MM))
      .filter(value => archFits(wall, { ...arch, [field]: value }, props.widthMm, props.depthMm))
  const value = candidates.sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0]
  if (value !== undefined && value !== arch[field]) {
    const patch: Partial<LayoutArch> = { [field]: value }
    emit('updateArch', { wallId: wall.id, index: gesture.index, patch })
  }
}

function startResizeWall(entity: LayoutEntity, event: PointerEvent) {
  if (entity.kind !== 'wall') return
  emit('select', entity.id)
  const point = pointerToMm(event)
  if (!point) return
  const vertical = Math.abs(entity.angle ?? (entity.width < entity.depth ? 90 : 0)) === 90
  resizingWall.value = {
    id: entity.id,
    vertical,
    fixed: vertical ? entity.y : entity.x,
    thickness: vertical ? entity.width : entity.depth,
  }
  const svg = (event.currentTarget as SVGElement).ownerSVGElement
  svg?.setPointerCapture(event.pointerId)
  event.preventDefault()
  event.stopPropagation()
}

function resizeWall(event: PointerEvent) {
  const resize = resizingWall.value
  if (!resize) return
  const entity = props.entities.find(item => item.id === resize.id)
  const point = pointerToMm(event)
  if (!entity || !point) return

  const limit = resize.vertical ? props.depthMm : props.widthMm
  const rawLength = Math.abs((resize.vertical ? point.y : point.x) - resize.fixed)
  const maxLength = Math.floor((limit - resize.fixed) / WALL_MODULE_MM) * WALL_MODULE_MM
  const requiredLength = Math.max(WALL_MODULE_MM, ...(entity.arches ?? []).map(arch => arch.offset + arch.span))
  const minLength = Math.ceil(requiredLength / WALL_MODULE_MM) * WALL_MODULE_MM
  if (maxLength < minLength) return
  let length = Math.min(maxLength, Math.max(minLength, Math.round(rawLength / WALL_MODULE_MM) * WALL_MODULE_MM))
  const endpoint = resize.vertical
    ? { x: entity.x + resize.thickness / 2, y: resize.fixed + length }
    : { x: resize.fixed + length, y: entity.y + resize.thickness / 2 }

  let closestSnap: { distance: number; length: number } | null = null
  for (const other of props.entities) {
    if (other.kind !== 'wall' || other.id === entity.id) continue
    const target = {
      x: Math.max(other.x, Math.min(other.x + other.width, endpoint.x)),
      y: Math.max(other.y, Math.min(other.y + other.depth, endpoint.y)),
    }
    const candidateLength = Math.round(Math.abs((resize.vertical ? target.y : target.x) - resize.fixed) / WALL_MODULE_MM) * WALL_MODULE_MM
    if (candidateLength < minLength || candidateLength > maxLength) continue
    const candidate = resize.vertical
      ? { x: endpoint.x, y: resize.fixed + candidateLength }
      : { x: resize.fixed + candidateLength, y: endpoint.y }
    const distance = Math.hypot(target.x - candidate.x, target.y - candidate.y)
    if (distance <= WALL_SNAP_MM && (!closestSnap || distance < closestSnap.distance)) {
      closestSnap = { distance, length: candidateLength }
    }
  }
  if (closestSnap) length = closestSnap.length

  const candidate = {
    ...entity,
    x: resize.vertical ? entity.x : resize.fixed,
    y: resize.vertical ? resize.fixed : entity.y,
    width: resize.vertical ? resize.thickness : length,
    depth: resize.vertical ? length : resize.thickness,
  }
  if (!positionIsClear(candidate, candidate.x, candidate.y, props.entities)) return

  emit('resizeWall', {
    id: entity.id,
    x: resize.vertical ? entity.x : resize.fixed,
    y: resize.vertical ? resize.fixed : entity.y,
    width: resize.vertical ? resize.thickness : length,
    depth: resize.vertical ? length : resize.thickness,
  })
}

function endDrag(event: PointerEvent) {
  if (archGesture.value && archGesture.value.pointerId !== event.pointerId) return
  dragging.value = null
  archGesture.value = null
  resizingWall.value = null
  const target = event.currentTarget as SVGSVGElement
  if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId)
}

function handleFocusOut(event: FocusEvent) {
  const svg = event.currentTarget as SVGSVGElement
  if (event.relatedTarget instanceof Node && svg.contains(event.relatedTarget)) return
  pointerFocused.value = false
}

function moveSelected(event: KeyboardEvent) {
  if (!props.selectedId) return
  if (props.selectedArch) return
  const entity = props.entities.find(item => item.id === props.selectedId)
  if (!entity?.movable) return
  const directions: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, 1],
    ArrowDown: [0, -1],
  }
  const direction = directions[event.key]
  if (!direction) return
  event.preventDefault()
  const step = event.shiftKey ? 1 : 10
  const x = Math.max(0, Math.min(props.widthMm - entity.width, entity.x + direction[0] * step))
  const y = Math.max(0, Math.min(props.depthMm - entity.depth, entity.y + direction[1] * step))
  const gridX = Math.max(0, Math.min(props.widthMm - entity.width, Math.round(x / 10) * 10))
  const gridY = Math.max(0, Math.min(props.depthMm - entity.depth, Math.round(y / 10) * 10))
  const resolved = resolveEntityPosition(entity, gridX, gridY, props.entities, props.widthMm, props.depthMm)
  emit('move', { id: entity.id, ...resolved })
}
</script>

<template>
  <svg
    :class="['design-plan-svg', pointerFocused && 'is-pointer-focus']"
    viewBox="0 0 1000 600"
    role="group"
    tabindex="0"
    :aria-label="PRODUCT_NAME + ' 展台平面布局'"
    @pointerdown.capture="pointerFocused = true"
    @focusout="handleFocusOut"
    @keydown.tab="pointerFocused = false"
    @pointermove="moveEntity"
    @pointerup="endDrag"
    @pointercancel="endDrag"
    @lostpointercapture="endDrag"
    @keydown="moveSelected"
  >
    <defs>
      <filter id="design-plan-shadow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="5" stdDeviation="7" flood-color="#17342d" flood-opacity=".12" />
      </filter>
    </defs>
    <rect class="design-plan-surface" x="0" y="0" width="1000" height="680" />
    <g class="design-plan-grid">
      <line v-for="x in gridX" :key="`x-${x}`" :x1="xToScreen(x)" :x2="xToScreen(x)" :y1="board.y" :y2="board.y + board.height" />
      <line v-for="y in gridY" :key="`y-${y}`" :x1="board.x" :x2="board.x + board.width" :y1="yToScreen(y)" :y2="yToScreen(y)" />
    </g>
    <rect class="design-plan-floor" :x="board.x" :y="board.y" :width="board.width" :height="board.height" filter="url(#design-plan-shadow)" />
    <g class="design-plan-grid design-plan-grid--minor">
      <line v-for="x in gridX" :key="`minor-x-${x}`" :x1="xToScreen(x)" :x2="xToScreen(x)" :y1="board.y" :y2="board.y + board.height" />
      <line v-for="y in gridY" :key="`minor-y-${y}`" :x1="board.x" :x2="board.x + board.width" :y1="yToScreen(y)" :y2="yToScreen(y)" />
    </g>
    <g class="design-plan-entities">
      <g
        v-for="entity in entities"
        :key="entity.id"
        :class="['design-plan-entity', `design-plan-entity--${entity.kind}`, selectedId === entity.id && 'is-selected', entity.unconfirmed && 'is-unconfirmed']"
        :transform="`translate(${xToScreen(entity.x)}, ${entityY(entity)})`"
        @pointerdown.stop="startDrag(entity, $event)"
      >
        <rect class="design-plan-entity__body" :width="entity.width * board.scale" :height="entityHeight(entity)" :fill="entity.color" />
        <rect v-if="entity.unconfirmed" class="design-plan-entity__review" :width="entity.width * board.scale" :height="entityHeight(entity)" />
        <g v-if="entity.unconfirmed" class="design-plan-review-label" :transform="`translate(${entity.width * board.scale / 2}, ${entityHeight(entity) / 2})`">
          <rect x="-34" y="-11" width="68" height="22" rx="11" />
          <text text-anchor="middle" dominant-baseline="middle">待复核</text>
        </g>
        <rect
          v-if="selectedId === entity.id && !selectedArch"
          class="design-plan-entity__selection"
          x="-2.5"
          y="-2.5"
          :width="entity.width * board.scale + 5"
          :height="entityHeight(entity) + 5"
          rx="3"
        />
        <rect
          v-if="selectedId === entity.id && !selectedArch && entity.kind === 'wall'"
          :class="['design-plan-wall-resize', Math.abs(entity.angle ?? (entity.width < entity.depth ? 90 : 0)) === 90 ? 'is-vertical' : 'is-horizontal']"
          :x="(Math.abs(entity.angle ?? (entity.width < entity.depth ? 90 : 0)) === 90 ? entity.width * board.scale / 2 - 7 : entity.width * board.scale - 7)"
          :y="(Math.abs(entity.angle ?? (entity.width < entity.depth ? 90 : 0)) === 90 ? -7 : entityHeight(entity) / 2 - 7)"
          width="14"
          height="14"
          rx="3"
          @pointerdown.stop="startResizeWall(entity, $event)"
        />
        <text
          v-if="entity.kind === 'fixture' || entity.kind === 'door'"
          :x="entity.width * board.scale / 2"
          :y="entityHeight(entity) / 2"
          text-anchor="middle"
          dominant-baseline="middle"
        >{{ entity.name }}</text>
      </g>
    </g>
    <g v-for="arch in canvasArches" :key="`${arch.wall.id}:${arch.index}`" :transform="arch.transform" class="design-plan-arch-group"
      :class="{ 'is-selected': arch.selected, 'is-vertical': arch.vertical, 'is-diagonal': arch.diagonal }">
      <rect :width="arch.span" :height="arch.reach" class="design-plan-arch" role="button" tabindex="0"
        :aria-label="`${arch.wall.name}顶部造型 ${arch.index + 1}`" :aria-pressed="arch.selected"
        @keydown.stop="selectArchByKeyboard(arch.wall, arch.index, $event)" @pointerdown.stop="startArchGesture(arch.wall, arch.index, 'offset', $event)" />
      <template v-if="arch.selected">
        <circle :cx="arch.span" :cy="arch.reach / 2" r="6" class="design-plan-arch-handle design-plan-arch-handle--span" @pointerdown.stop="startArchGesture(arch.wall, arch.index, 'span', $event)"><title>拖动调整带宽</title></circle>
        <circle :cx="arch.span / 2" :cy="arch.reach" r="6" class="design-plan-arch-handle design-plan-arch-handle--reach" @pointerdown.stop="startArchGesture(arch.wall, arch.index, 'reach', $event)"><title>拖动调整伸出深度</title></circle>
      </template>
    </g>
    <g class="design-plan-dimension design-plan-dimension--width">
      <line :x1="board.x" :x2="board.x + board.width" :y1="board.y - 25" :y2="board.y - 25" />
      <line :x1="board.x" :x2="board.x" :y1="board.y - 31" :y2="board.y - 19" />
      <line :x1="board.x + board.width" :x2="board.x + board.width" :y1="board.y - 31" :y2="board.y - 19" />
      <rect :x="board.x + board.width / 2 - 61" :y="board.y - 55" width="122" height="34" rx="6" />
      <text :x="board.x + board.width / 2" :y="board.y - 41" text-anchor="middle">正面宽</text>
      <text class="value" :x="board.x + board.width / 2" :y="board.y - 27" text-anchor="middle">{{ widthMm }} <tspan>mm</tspan></text>
    </g>
    <g class="design-plan-dimension design-plan-dimension--depth">
      <line :x1="board.x - 22" :x2="board.x - 22" :y1="board.y" :y2="board.y + board.height" />
      <line :x1="board.x - 28" :x2="board.x - 16" :y1="board.y" :y2="board.y" />
      <line :x1="board.x - 28" :x2="board.x - 16" :y1="board.y + board.height" :y2="board.y + board.height" />
      <rect :x="board.x - 87" :y="board.y + board.height / 2 - 17" width="74" height="34" rx="6" />
      <text :x="board.x - 50" :y="board.y + board.height / 2 - 3" text-anchor="middle">进深</text>
      <text class="value" :x="board.x - 50" :y="board.y + board.height / 2 + 12" text-anchor="middle">{{ depthMm }} <tspan>mm</tspan></text>
    </g>
    <text class="design-plan-entrance" :x="board.x + board.width / 2" :y="board.y + board.height + 39" text-anchor="middle">{{ entranceLabel }}</text>
    <text class="design-plan-note" x="26" y="580">{{ selectedArch ? '拖动造型沿墙移动（62 mm / 步） · 拖动手柄调整尺寸（496 mm / 步）' : '500 mm / 格 · 墙长按 496 mm 模数 · 点击顶部造型可选中' }}</text>
  </svg>
</template>

<style scoped>
.design-plan-arch { fill: hsl(var(--primary) / .12); stroke: hsl(var(--primary) / .7); stroke-dasharray: 5 3; }
.design-plan-arch-group { cursor: grab; }
.design-plan-arch-group:active { cursor: grabbing; }
.design-plan-arch-group.is-selected .design-plan-arch { fill: hsl(var(--primary) / .22); stroke-width: 3; }
.design-plan-arch-handle { fill: hsl(var(--background)); stroke: hsl(var(--primary)); stroke-width: 2; cursor: nwse-resize; }
.design-plan-arch-handle--span { cursor: ew-resize; }
.design-plan-arch-handle--reach { cursor: ns-resize; }
.is-vertical .design-plan-arch-handle--span { cursor: ns-resize; }
.is-vertical .design-plan-arch-handle--reach { cursor: ew-resize; }
.is-diagonal .design-plan-arch-handle { cursor: move; }
.design-plan-svg { display: block; width: 100%; height: 100%; background: hsl(var(--muted) / .28); touch-action: none; user-select: none; outline: none; }
.design-plan-svg:focus { outline: none; }
.design-plan-svg:not(.is-pointer-focus):focus-visible { outline: 2px solid hsl(var(--ring)); outline-offset: -2px; }
.design-plan-arch:focus { outline: none; }
.design-plan-svg:not(.is-pointer-focus) .design-plan-arch:focus-visible { stroke: hsl(var(--ring)); stroke-width: 2.5; }
.design-plan-surface { fill: hsl(var(--muted) / .2); }
.design-plan-floor { fill: hsl(var(--background)); stroke: hsl(var(--border)); stroke-width: 1.5; }
.design-plan-grid line { stroke: hsl(var(--border) / .68); stroke-width: 1; stroke-dasharray: 4 5; }
.design-plan-grid--minor line { stroke: hsl(var(--border) / .25); stroke-dasharray: 2 6; }
.design-plan-entity { cursor: pointer; }
.design-plan-entity--wall .design-plan-entity__body { fill: hsl(202 24% 30%); }
.design-plan-entity.is-unconfirmed .design-plan-entity__body { fill: hsl(var(--destructive) / .16); }
.design-plan-entity__review { fill: none; stroke: hsl(var(--destructive)); stroke-width: 3; stroke-dasharray: 8 5; vector-effect: non-scaling-stroke; pointer-events: none; }
.design-plan-review-label rect { fill: hsl(var(--destructive)); stroke: hsl(var(--background)); stroke-width: 1; vector-effect: non-scaling-stroke; }
.design-plan-entity--column .design-plan-entity__body { fill: hsl(163 24% 38%); }
.design-plan-entity--fixture .design-plan-entity__body { fill: hsl(210 40% 88%); stroke: hsl(205 22% 58%); stroke-width: 1.2; }
.design-plan-entity--door .design-plan-entity__body { fill: hsl(30 60% 90%); stroke: hsl(26 70% 55%); stroke-width: 1.2; }
.design-plan-entity text { fill: hsl(200 24% 36%); font-size: 13px; pointer-events: none; }
.design-plan-entity.is-selected text { fill: hsl(var(--foreground)); font-weight: 700; }
.design-plan-entity .design-plan-review-label text { fill: hsl(var(--destructive-foreground)); font-size: 11px; font-weight: 700; }
.design-plan-entity__selection { fill: hsl(var(--primary) / .12); stroke: hsl(var(--primary)); stroke-width: 2.5; vector-effect: non-scaling-stroke; pointer-events: none; }
.design-plan-wall-resize { fill: hsl(var(--primary)); stroke: hsl(var(--background)); stroke-width: 2; vector-effect: non-scaling-stroke; }
.design-plan-wall-resize.is-horizontal { cursor: ew-resize; }
.design-plan-wall-resize.is-vertical { cursor: ns-resize; }
.design-plan-dimension line { stroke: hsl(162 18% 56%); stroke-width: 1.2; }
.design-plan-dimension rect { fill: hsl(var(--card)); stroke: hsl(var(--border)); stroke-width: 1; }
.design-plan-dimension text { fill: hsl(164 17% 36%); font-size: 11px; }
.design-plan-dimension .value { font-size: 13px; font-weight: 700; }
.design-plan-dimension tspan { font-size: 10px; font-weight: 500; }
.design-plan-entrance { fill: hsl(18 100% 62%); font-size: 13px; font-weight: 700; }
.design-plan-note { fill: hsl(var(--muted-foreground)); font-size: 11px; }
</style>
