<script setup lang="ts">
import { Copy, Lock, RotateCw, Trash2, Unlock } from 'lucide-vue-next'
import { alignPlacement, type PlanPoint } from './plan-alignment'
import { planTone } from './plan-colors'
import { computed, ref } from 'vue'
import type { LayoutArch, LayoutEntity } from './types'
import { ARCH_MODULE_MM, ARCH_OFFSET_STEP_MM, archFits, archFrame, archReachOptions } from './product-system'
import { entitiesOverlap, WALL_SNAP_MM, footprint, planAngle, rotateEntity, verticalWall, positionIsClear, resolveEntityPosition } from './placement-geometry'

const props = withDefaults(defineProps<{
  widthMm: number
  depthMm: number
  entities: LayoutEntity[]
  selectedId: string | null
  entrance: 'bottom' | 'top' | 'left' | 'right' | 'unknown'
  selectedArch?: { wallId: string; index: number } | null
  zoom?: number
  pan?: PlanPoint
  panMode?: boolean
  snap?: boolean
  showGrid?: boolean
  showDimensions?: boolean
  dropPreview?: LayoutEntity | null
  dropInvalid?: boolean
}>(), { zoom: 1, pan: () => ({ x: 0, y: 0 }), snap: true, showGrid: true, showDimensions: true })

const emit = defineEmits<{
  duplicate: []
  toggleLock: []
  remove: []
  deselect: []
  'update:zoom': [zoom: number]
  'update:pan': [pan: PlanPoint]
  select: [id: string]
  move: [payload: { id: string; x: number; y: number }]
  rotate: [entity: LayoutEntity]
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
  return { x: props.pan.x + (viewBox.width - width) / 2, y: props.pan.y + 70 + (maxHeight - height) / 2, width, height, scale }
})
const gridX = computed(() => Array.from({ length: Math.floor(props.widthMm / 500) + 1 }, (_, index) => index * 500))
const gridY = computed(() => Array.from({ length: Math.floor(props.depthMm / 500) + 1 }, (_, index) => index * 500))
const dragging = ref<{ id: string; pointerId: number; dx: number; dy: number } | null>(null)
const pointerFocused = ref(false)
const archGesture = ref<{ wallId: string; index: number; field: 'offset' | 'span' | 'reach'; x: number; y: number; initial: number; pointerId: number } | null>(null)
const resizingWall = ref<{
  initial: LayoutEntity; pointerId: number; dx: number; dy: number; start: { x: number; y: number }
} | null>(null)
const entranceLabel = computed(() => props.entrance === 'top' ? '↓ 主入口' : props.entrance === 'left' ? '→ 主入口' : props.entrance === 'right' ? '← 主入口' : '↑ 主入口')

function xToScreen(value: number) { return board.value.x + value * board.value.scale }
function yToScreen(value: number) { return board.value.y + (props.depthMm - value) * board.value.scale }
const rotation = ref<{ entity: LayoutEntity; pointer: number; start: number; x: number; y: number; dragged: boolean } | null>(null)
const preview = ref<LayoutEntity | null>(null)
const interactionMessage = ref('')
const visibleEntities = computed(() => props.entities.map(item => preview.value?.id === item.id ? preview.value : item))
const selected = computed(() => visibleEntities.value.find(item => item.id === props.selectedId && !props.selectedArch))

function entityTransform(entity: LayoutEntity) {
  const { cx, cy, angle } = footprint(entity)
  return `translate(${xToScreen(cx)}, ${yToScreen(cy)}) rotate(${entity.kind === 'wall' && angle % 180 === 0 ? 0 : angle}) translate(${-entity.width * board.value.scale / 2}, ${-entityHeight(entity) / 2})`
}

const handle = computed(() => {
  const entity = selected.value
  if (!entity || entity.locked || entity.kind === 'column') return null
  const { cx, cy } = footprint(entity)
  const angle = planAngle(entity)
  const wall = entity.kind === 'wall'
  const length = verticalWall(entity) ? entity.depth : entity.width
  const thickness = verticalWall(entity) ? entity.width : entity.depth
  const radius = (wall ? thickness : length) * board.value.scale / 2
  const normal = (angle - 90) * Math.PI / 180
  const towardCenter = (props.widthMm / 2 - cx) * Math.cos(normal) - (props.depthMm / 2 - cy) * Math.sin(normal)
  const direction = wall ? angle + (towardCenter < 0 ? 90 : -90) : angle
  const center = `translate(${xToScreen(cx)}, ${yToScreen(cy)})`
  return {
    angle, radius, direction, transform: `${center} rotate(${direction})`,
    ends: wall ? {
      transform: `${center} rotate(${angle})`,
      offset: length * board.value.scale / 2,
      cursor: ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][((angle % 180 + 180) % 180) / 45],
    } : null,
  }
})

function bearing(entity: LayoutEntity, point: { x: number; y: number }) {
  const { cx, cy } = footprint(entity)
  return Math.atan2(cy - point.y, point.x - cx) * 180 / Math.PI
}

function startRotation(event: PointerEvent) {
  const entity = selected.value
  const point = pointerToMm(event)
  if (!entity || !point || event.button !== 0 || rotation.value || dragging.value || resizingWall.value || archGesture.value) return
  interactionMessage.value = ''
  rotation.value = { entity, pointer: event.pointerId, start: bearing(entity, point), x: event.clientX, y: event.clientY, dragged: false }
  const svg = (event.currentTarget as SVGElement).ownerSVGElement
  svg?.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function previewAngle(entity: LayoutEntity, degrees: number) {
  const next = rotateEntity(entity, degrees, props.widthMm, props.depthMm)
  const valid = next && positionIsClear(next, next.x, next.y, props.entities)
    && (next.arches ?? []).every(arch => archFits(next, arch, props.widthMm, props.depthMm))
  interactionMessage.value = valid ? '' : '旋转后超出展位或与其他构件重叠，请调整位置'
  preview.value = valid ? next : null
}

function commitRotation() {
  if (preview.value && preview.value.angle !== props.entities.find(item => item.id === preview.value?.id)?.angle) {
    emit('rotate', preview.value)
  }
  preview.value = null
}

function rotateStep() {
  if (!selected.value || !handle.value) return
  previewAngle(selected.value, planAngle(selected.value) + 45)
  commitRotation()
}

function entityHeight(entity: LayoutEntity) { return entity.depth * board.value.scale }

const canvasArches = computed(() => visibleEntities.value.flatMap(wall => (wall.arches ?? []).map((arch, index) => {
  const frame = archFrame(wall, arch, props.widthMm, props.depthMm)
  const mount = frame.mount(arch.offset)
  return {
    wall, index,
    transform: `translate(${xToScreen(mount.x)}, ${board.value.y + mount.y * board.value.scale}) rotate(${frame.angle}) scale(1, ${frame.side})`,
    span: arch.span * board.value.scale,
    reach: arch.reach * board.value.scale,
    vertical: Math.abs(frame.angle) % 180 === 90,
    diagonal: frame.angle % 90 !== 0,
    selected: props.selectedArch?.wallId === wall.id && props.selectedArch.index === index,
  }
})))

const canvas = ref<SVGSVGElement>()
const panning = ref<(PlanPoint & { pointer: number }) | null>(null)
const guides = ref<{ guideX?: number; guideY?: number }>({})
const conflict = ref('')
const boundary = ref(false)

function localPoint(clientX: number, clientY: number) {
  const svg = canvas.value
  if (!svg?.getScreenCTM) return null
  const matrix = svg.getScreenCTM()
  if (!matrix) return null
  const pointer = svg.createSVGPoint()
  pointer.x = clientX
  pointer.y = clientY
  return pointer.matrixTransform(matrix.inverse())
}

function clientToMm(clientX: number, clientY: number) {
  const local = localPoint(clientX, clientY)
  if (!local) return null
  return {
    x: (local.x - board.value.x) / board.value.scale,
    y: props.depthMm - (local.y - board.value.y) / board.value.scale,
  }
}

defineExpose({ clientToMm, cancelDrag })

function pointerToMm(event: PointerEvent) {
  return clientToMm(event.clientX, event.clientY)
}

function setPan(x: number, y: number, zoom: number) {
  const maxX = (viewBox.width + board.value.width * zoom / props.zoom) / 2 - 100
  const maxY = (viewBox.height + board.value.height * zoom / props.zoom) / 2 - 100
  emit('update:pan', { x: Math.min(maxX, Math.max(-maxX, x)), y: Math.min(maxY, Math.max(-maxY, y)) })
}

function wheelZoom(event: WheelEvent) {
  if (panning.value || dragging.value || resizingWall.value || rotation.value || archGesture.value) return
  const local = localPoint(event.clientX, event.clientY)
  if (!local) return
  const zoom = Math.min(3, Math.max(.5, Math.round(props.zoom * 10 - Math.sign(event.deltaY)) / 10))
  const ratio = zoom / props.zoom
  const { x, y } = board.value
  setPan(props.pan.x + (local.x - x - board.value.width / 2) * (1 - ratio),
    props.pan.y + (local.y - y - board.value.height / 2) * (1 - ratio), zoom)
  emit('update:zoom', zoom)
}

function beginPointer(event: PointerEvent) {
  pointerFocused.value = true
  if (dragging.value || panning.value || rotation.value || resizingWall.value || archGesture.value) {
    event.stopPropagation()
    return
  }
  interactionMessage.value = ''
  if (!props.panMode && event.button !== 1) return
  event.stopPropagation()
  event.preventDefault()
  const point = localPoint(event.clientX, event.clientY)
  if (!point) return
  panning.value = { pointer: event.pointerId, x: point.x - props.pan.x, y: point.y - props.pan.y }
  canvas.value?.setPointerCapture(event.pointerId)
}

function startDrag(entity: LayoutEntity, event: PointerEvent) {
  interactionMessage.value = ''
  emit('select', entity.id)
  const target = event.currentTarget as SVGElement
  const svg = target.ownerSVGElement
  svg?.focus({ preventScroll: true })
  if (entity.locked) {
    interactionMessage.value = '构件已锁定，请先解锁'
    return
  }
  if (!entity.movable || event.button !== 0) return
  const point = pointerToMm(event)
  if (!point) return
  dragging.value = { id: entity.id, pointerId: event.pointerId, dx: point.x - entity.x, dy: point.y - entity.y }
  svg?.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function moveEntity(event: PointerEvent) {
  if (panning.value) {
    if (event.pointerId !== panning.value.pointer) return
    const local = localPoint(event.clientX, event.clientY)
    if (local) setPan(local.x - panning.value.x, local.y - panning.value.y, props.zoom)
    return
  }
  const gesture = rotation.value
  if (gesture) {
    if (gesture.pointer !== event.pointerId) return
    if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 4) gesture.dragged = true
    const point = pointerToMm(event)
    if (gesture.dragged && point) previewAngle(gesture.entity, planAngle(gesture.entity) + bearing(gesture.entity, point) - gesture.start)
    return
  }
  if (archGesture.value) {
    updateArchGesture(event)
    return
  }
  if (resizingWall.value) {
    resizeWall(event)
    return
  }
  if (!dragging.value || dragging.value.pointerId !== event.pointerId) return
  const entity = props.entities.find(item => item.id === dragging.value?.id)
  if (!entity) return
  const point = pointerToMm(event)
  if (!point) return
  const x = point.x - dragging.value.dx
  const y = point.y - dragging.value.dy
  const snap = props.snap && !event.altKey
  const step = snap ? 10 : 1
  const requested = { ...entity, x: Math.round(x / step) * step, y: Math.round(y / step) * step }
  const base = resolveEntityPosition(entity, requested.x, requested.y, props.entities, props.widthMm, props.depthMm, snap)
  const aligned = snap ? alignPlacement({ ...entity, ...base }, props.entities, props.widthMm, props.depthMm) : undefined
  const resolved = aligned ? { x: aligned.x, y: aligned.y } : base
  const box = footprint(requested)
  boundary.value = requested.x < 0 || requested.y < 0 || requested.x + box.width > props.widthMm || requested.y + box.depth > props.depthMm
  const blocked = Math.max(Math.abs(requested.x - resolved.x), Math.abs(requested.y - resolved.y)) > (snap ? WALL_SNAP_MM : 0)
  const hit = blocked && props.entities.find(other => other.id !== entity.id && entitiesOverlap(requested, other))
  conflict.value = hit ? hit.id : ''
  guides.value = aligned && !hit ? aligned : {}
  interactionMessage.value = hit ? '与「' + hit.name + '」重叠' : boundary.value ? '已到达展位边界' : ''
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
  if (entity.locked) return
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

function startResizeWall(side: number, event: PointerEvent) {
  const entity = selected.value
  const start = pointerToMm(event)
  if (!entity || entity.kind !== 'wall' || !start || event.button !== 0 || rotation.value || dragging.value || archGesture.value || resizingWall.value) return
  interactionMessage.value = ''
  const radians = planAngle(entity) * Math.PI / 180
  resizingWall.value = {
    initial: { ...entity }, pointerId: event.pointerId, start,
    dx: side * Math.cos(radians), dy: -side * Math.sin(radians),
  }
  const svg = (event.currentTarget as SVGElement).ownerSVGElement
  svg?.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function resizeWall(event: PointerEvent) {
  const resize = resizingWall.value
  if (!resize || event.pointerId !== resize.pointerId) return
  const point = pointerToMm(event)
  if (!point) return
  const { initial, start, dx, dy } = resize
  const vertical = verticalWall(initial)
  const original = vertical ? initial.depth : initial.width
  const delta = (point.x - start.x) * dx + (point.y - start.y) * dy
  const required = Math.max(WALL_MODULE_MM, ...(initial.arches ?? []).map(arch => arch.offset + arch.span))
  const minLength = Math.ceil(required / WALL_MODULE_MM) * WALL_MODULE_MM
  const requested = Math.min(original + delta, Math.hypot(props.widthMm, props.depthMm))
  const snapped = Math.max(minLength, Math.round(requested / WALL_MODULE_MM) * WALL_MODULE_MM)
  const { cx, cy } = footprint(initial)
  // Move the center by half the change to keep the opposite endpoint fixed.
  // A fast drag can pass the floor edge or another object in one pointer event.
  for (let length = snapped; length >= minLength; length -= WALL_MODULE_MM) {
    const width = vertical ? initial.width : length
    const depth = vertical ? length : initial.depth
    const candidate = { ...initial, width, depth }
    const bounds = footprint(candidate)
    const shift = (length - original) / 2
    const x = Math.round(cx + shift * dx - bounds.width / 2)
    const y = Math.round(cy + shift * dy - bounds.depth / 2)
    if (x < 0 || y < 0 || x + bounds.width > props.widthMm || y + bounds.depth > props.depthMm
      || !positionIsClear(candidate, x, y, props.entities)
      || candidate.arches?.some(arch => !archFits({ ...candidate, x, y }, arch, props.widthMm, props.depthMm))) continue
    interactionMessage.value = length < snapped ? '已达到可用长度 ' + length + ' mm' : ''
    emit('resizeWall', { id: initial.id, x, y, width, depth })
    return
  }
}

function endDrag(event: PointerEvent) {
  const gesture = rotation.value
  if (event.type === 'pointerup' && gesture?.pointer === event.pointerId) {
    if (gesture.dragged) commitRotation()
    else rotateStep()
  }
  resetDrag(event.pointerId)
}

function cancelDrag(pointerId: number) {
  interactionMessage.value = ''
  resetDrag(pointerId)
}

function resetDrag(pointerId: number) {
  if (panning.value && panning.value.pointer !== pointerId) return
  if (dragging.value && dragging.value.pointerId !== pointerId) return
  if (resizingWall.value && resizingWall.value.pointerId !== pointerId) return
  if (archGesture.value && archGesture.value.pointerId !== pointerId) return
  if (rotation.value && rotation.value.pointer !== pointerId) return
  panning.value = null
  guides.value = {}
  conflict.value = ''
  boundary.value = false
  preview.value = null
  rotation.value = null
  dragging.value = null
  archGesture.value = null
  resizingWall.value = null
  const target = canvas.value
  if (target?.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId)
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
  if (!entity?.movable || entity.locked) return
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
  const gridX = entity.x + direction[0] * step
  const gridY = entity.y + direction[1] * step
  const resolved = resolveEntityPosition(entity, gridX, gridY, props.entities, props.widthMm, props.depthMm, false)
  interactionMessage.value = gridX !== resolved.x || gridY !== resolved.y ? '移动后超出展位或与其他构件重叠' : ''
  emit('move', { id: entity.id, ...resolved })
}

const tools = computed(() => {
  const entity = selected.value
  if (!entity || dragging.value || resizingWall.value || rotation.value || props.panMode || props.dropPreview) return null
  const { cx, cy, depth } = footprint(entity)
  const above = yToScreen(cy + depth / 2) - 102
  const below = yToScreen(cy - depth / 2) + 58
  const x = Math.max(8, Math.min(824, xToScreen(cx) - 84))
  const y = Math.min(510, above >= 8 ? above : Math.max(8, below))
  const actions = [
    { label: '复制构件', icon: Copy, run: () => emit('duplicate'), disabled: false },
    { label: '旋转 45°', icon: RotateCw, run: rotateStep, disabled: !handle.value },
    { label: entity.locked ? '解锁构件' : '锁定构件', icon: entity.locked ? Unlock : Lock, run: () => emit('toggleLock'), disabled: false },
    { label: '删除构件', icon: Trash2, run: () => emit('remove'), disabled: !!entity.locked },
  ]
  return { x, y, actions }
})

const measurements = computed(() => {
  const item = selected.value
  if (!item || !props.showDimensions) return ''
  const box = footprint(item)
  const length = verticalWall(item) ? item.depth : item.width
  const thickness = verticalWall(item) ? item.width : item.depth
  const modules = item.kind === 'wall' && length % WALL_MODULE_MM === 0 ? ' · ' + length / WALL_MODULE_MM + ' × 496' : ''
  const dimensions = length + ' × ' + thickness + ' mm' + modules + ' · ' + planAngle(item) + '°'
  const gaps = [item.x, props.widthMm - item.x - box.width, props.depthMm - item.y - box.depth, item.y].map(Math.round)
  let nearest = Infinity
  for (const peer of props.entities) {
    if (peer.id === item.id) continue
    const other = footprint(peer)
    const dx = Math.abs(box.cx - other.cx) - (box.width + other.width) / 2
    const dy = Math.abs(box.cy - other.cy) - (box.depth + other.depth) / 2
    if (dx <= 0 && dy >= 0) nearest = Math.min(nearest, dy)
    if (dy <= 0 && dx >= 0) nearest = Math.min(nearest, dx)
  }
  const spacing = Number.isFinite(nearest) ? ' · 相邻投影间距 ' + Math.round(nearest) + ' mm' : ''
  return dimensions + ' · 左/右/上/下 ' + gaps.join('/') + ' mm' + spacing
})
</script>

<template>
  <svg
    ref="canvas"
    :class="['design-plan-svg', panMode && 'pan-mode', panning && 'is-panning', pointerFocused && 'is-pointer-focus']"
    viewBox="0 0 1000 600"
    role="group"
    tabindex="0"
    aria-label="展台平面布局"
    @pointerdown.capture="beginPointer"
    @pointerdown="emit('deselect')"
    @wheel.prevent="wheelZoom"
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
    <g v-if="showGrid" class="design-plan-grid">
      <line v-for="x in gridX" :key="`x-${x}`" :x1="xToScreen(x)" :x2="xToScreen(x)" :y1="board.y" :y2="board.y + board.height" />
      <line v-for="y in gridY" :key="`y-${y}`" :x1="board.x" :x2="board.x + board.width" :y1="yToScreen(y)" :y2="yToScreen(y)" />
    </g>
    <rect class="design-plan-floor" :class="{ 'is-blocked': boundary }" :x="board.x" :y="board.y" :width="board.width" :height="board.height" filter="url(#design-plan-shadow)" />
    <g v-if="showGrid" class="design-plan-grid design-plan-grid--minor">
      <line v-for="x in gridX" :key="`minor-x-${x}`" :x1="xToScreen(x)" :x2="xToScreen(x)" :y1="board.y" :y2="board.y + board.height" />
      <line v-for="y in gridY" :key="`minor-y-${y}`" :x1="board.x" :x2="board.x + board.width" :y1="yToScreen(y)" :y2="yToScreen(y)" />
    </g>
    <g class="design-plan-entities">
      <g
        v-for="entity in visibleEntities"
        :key="entity.id"
        :data-plan-tone="planTone(entity)"
        :class="['design-plan-entity', `design-plan-entity--${entity.kind}`, selectedId === entity.id && 'is-selected', entity.unconfirmed && 'is-unconfirmed', conflict === entity.id && 'is-blocked', entity.locked && 'is-locked']"
        :transform="entityTransform(entity)"
        @pointerdown.stop="startDrag(entity, $event)"
      >
        <rect class="design-plan-entity__body" :width="entity.width * board.scale" :height="entityHeight(entity)" />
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
        <text
          v-if="entity.kind === 'fixture' || entity.kind === 'door'"
          :transform="`rotate(${-footprint(entity).angle} ${entity.width * board.scale / 2} ${entityHeight(entity) / 2})`"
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
      <template v-if="arch.selected && !arch.wall.locked">
        <circle :cx="arch.span" :cy="arch.reach / 2" r="6" class="design-plan-arch-handle design-plan-arch-handle--span" @pointerdown.stop="startArchGesture(arch.wall, arch.index, 'span', $event)"><title>拖动调整带宽</title></circle>
        <circle :cx="arch.span / 2" :cy="arch.reach" r="6" class="design-plan-arch-handle design-plan-arch-handle--reach" @pointerdown.stop="startArchGesture(arch.wall, arch.index, 'reach', $event)"><title>拖动调整伸出深度</title></circle>
      </template>
    </g>
    <g v-if="showDimensions" class="design-plan-dimension design-plan-dimension--width">
      <line :x1="board.x" :x2="board.x + board.width" :y1="board.y - 25" :y2="board.y - 25" />
      <line :x1="board.x" :x2="board.x" :y1="board.y - 31" :y2="board.y - 19" />
      <line :x1="board.x + board.width" :x2="board.x + board.width" :y1="board.y - 31" :y2="board.y - 19" />
      <rect :x="board.x + board.width / 2 - 61" :y="board.y - 55" width="122" height="34" rx="6" />
      <text :x="board.x + board.width / 2" :y="board.y - 41" text-anchor="middle">正面宽</text>
      <text class="value" :x="board.x + board.width / 2" :y="board.y - 27" text-anchor="middle">{{ widthMm }} <tspan>mm</tspan></text>
    </g>
    <g v-if="showDimensions" class="design-plan-dimension design-plan-dimension--depth">
      <line :x1="board.x - 22" :x2="board.x - 22" :y1="board.y" :y2="board.y + board.height" />
      <line :x1="board.x - 28" :x2="board.x - 16" :y1="board.y" :y2="board.y" />
      <line :x1="board.x - 28" :x2="board.x - 16" :y1="board.y + board.height" :y2="board.y + board.height" />
      <rect :x="board.x - 87" :y="board.y + board.height / 2 - 17" width="74" height="34" rx="6" />
      <text :x="board.x - 50" :y="board.y + board.height / 2 - 3" text-anchor="middle">进深</text>
      <text class="value" :x="board.x - 50" :y="board.y + board.height / 2 + 12" text-anchor="middle">{{ depthMm }} <tspan>mm</tspan></text>
    </g>
    <g class="design-plan-guides" pointer-events="none">
      <line v-if="guides.guideX !== undefined" :x1="xToScreen(guides.guideX)" :x2="xToScreen(guides.guideX)" :y1="board.y" :y2="board.y + board.height" />
      <line v-if="guides.guideY !== undefined" :y1="yToScreen(guides.guideY)" :y2="yToScreen(guides.guideY)" :x1="board.x" :x2="board.x + board.width" />
    </g>
    <rect v-if="dropPreview" class="design-plan-drop" :class="{ 'is-blocked': dropInvalid }"
      :transform="entityTransform(dropPreview)" :width="dropPreview.width * board.scale" :height="entityHeight(dropPreview)" pointer-events="none" />
    <g v-if="tools" :transform="`translate(${tools.x},${tools.y})`" class="design-plan-tools" role="toolbar" aria-label="构件操作" @pointerdown.stop>
      <rect width="168" height="44" rx="10" class="tools-background" />
      <g v-for="(action,index) in tools.actions" :key="action.label" :transform="`translate(${index * 42},0)`"
        role="button" :tabindex="action.disabled ? -1 : 0" :aria-label="action.label" :aria-disabled="action.disabled"
        @click.stop="!action.disabled && action.run()" @keydown.enter.stop.prevent="!action.disabled && action.run()" @keydown.space.stop.prevent="!action.disabled && action.run()">
        <title>{{ action.label }}</title>
        <rect x="2" y="3" width="38" height="38" rx="7" fill="transparent" />
        <component :is="action.icon" x="10" y="11" :size="22" pointer-events="none" />
      </g>
    </g>
    <g v-if="handle?.ends" :transform="handle.ends.transform">
      <g v-for="side in [-1, 1]" :key="side" :transform="`translate(${side * handle.ends.offset}, 0)`"
        :style="{ cursor: handle.ends.cursor }" @pointerdown.stop="startResizeWall(side, $event)">
        <title>拖动此端调整墙长，另一端固定</title>
        <rect x="-12" y="-12" width="24" height="24" fill="transparent" />
        <rect class="design-plan-wall-resize" x="-7" y="-7" width="14" height="14" rx="3" />
      </g>
    </g>
    <g v-if="handle" :transform="handle.transform" class="design-plan-rotation">
      <line :x1="handle.radius + 4" :x2="handle.radius + 32" />
      <g :transform="`translate(${handle.radius + 32},0) rotate(${-handle.direction})`"
        class="design-plan-rotate" role="button" tabindex="0" aria-label="顺时针旋转 45°"
        @pointerdown.stop="startRotation" @keydown.enter.stop.prevent="rotateStep" @keydown.space.stop.prevent="rotateStep">
        <title>点击顺时针旋转 45°，或拖动旋转</title>
        <circle r="19" fill="transparent" stroke="none" />
        <circle r="13" class="design-plan-rotate-disc" />
        <path d="M6 -2 A6.4 6.4 0 1 0 6 2 M6 -7 V-2 H1" fill="none" stroke-linejoin="round" stroke-linecap="round" />
      </g>
    </g>
    <text class="design-plan-entrance" :x="board.x + board.width / 2" :y="board.y + board.height + 39" text-anchor="middle">{{ entranceLabel }}</text>
    <g pointer-events="none" class="design-plan-readout">
      <rect x="12" y="556" width="976" height="38" rx="7" />
      <text x="500" y="581" text-anchor="middle" :class="{ 'has-warning': interactionMessage && selected }">
        {{ selected && interactionMessage || measurements || (selectedArch ? '沿墙移动 62 mm / 步 · 手柄调整尺寸 496 mm / 步' : showGrid ? '500 mm / 格 · 墙长按 496 mm 模数 · Alt 拖动取消吸附' : '墙长按 496 mm 模数 · Alt 拖动取消吸附') }}
      </text>
    </g>
  </svg>
</template>

<style scoped>
.design-plan-rotation { stroke: hsl(var(--primary)); stroke-width: 2.4; }
.design-plan-rotation line { pointer-events: none; }
.design-plan-rotate { cursor: grab; }
.design-plan-rotate:active { cursor: grabbing; }
.design-plan-rotate-disc { fill: hsl(var(--background)); }
.design-plan-rotate:hover .design-plan-rotate-disc { fill: hsl(var(--accent)); }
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
.design-plan-entity__body { fill: hsl(var(--plan-color)); }
.design-plan-entity__review { fill: none; stroke: hsl(var(--destructive)); stroke-width: 3; stroke-dasharray: 8 5; vector-effect: non-scaling-stroke; pointer-events: none; }
.design-plan-review-label rect { fill: hsl(var(--destructive)); stroke: hsl(var(--background)); stroke-width: 1; vector-effect: non-scaling-stroke; }
.design-plan-entity--fixture .design-plan-entity__body,
.design-plan-entity--door .design-plan-entity__body {
  fill: color-mix(in srgb, hsl(var(--plan-color)) 36%, hsl(var(--background)));
  stroke: hsl(var(--plan-color));
  stroke-width: 1.5;
}
.design-plan-entity text { fill: hsl(var(--foreground)); font-size: 13px; pointer-events: none; }
.design-plan-entity.is-selected text { font-weight: 700; }
.design-plan-entity .design-plan-review-label text { fill: hsl(var(--destructive-foreground)); font-size: 11px; font-weight: 700; }
.design-plan-entity__selection { fill: none; stroke: hsl(var(--primary)); stroke-width: 2.5; vector-effect: non-scaling-stroke; pointer-events: none; }
.design-plan-wall-resize { fill: hsl(var(--primary)); stroke: hsl(var(--background)); stroke-width: 2; vector-effect: non-scaling-stroke; }
.design-plan-dimension line { stroke: hsl(162 18% 56%); stroke-width: 1.2; }
.design-plan-dimension rect { fill: hsl(var(--card)); stroke: hsl(var(--border)); stroke-width: 1; }
.design-plan-dimension text { fill: hsl(164 17% 36%); font-size: 11px; }
.design-plan-dimension .value { font-size: 13px; font-weight: 700; }
.design-plan-dimension tspan { font-size: 10px; font-weight: 500; }
.design-plan-entrance { fill: hsl(18 100% 62%); font-size: 13px; font-weight: 700; }
.design-plan-svg.pan-mode, .design-plan-svg.pan-mode * { cursor: grab !important; }
.design-plan-svg.is-panning, .design-plan-svg.is-panning * { cursor: grabbing !important; }
.design-plan-readout rect { fill: hsl(var(--card) / .88); }
.design-plan-readout text { fill: hsl(var(--foreground)); font-size: 17px; font-weight: 500; }
.design-plan-readout .has-warning { fill: hsl(var(--destructive)); }
.design-plan-guides line, .design-plan-drop { stroke: hsl(var(--primary)); stroke-width: 2; stroke-dasharray: 7 5; }
.design-plan-drop { fill: hsl(var(--primary) / .16); }
.design-plan-drop.is-blocked, .design-plan-floor.is-blocked, .design-plan-entity.is-blocked .design-plan-entity__body { stroke: hsl(var(--destructive)); stroke-width: 4; }
.design-plan-entity.is-locked { cursor: not-allowed; }
.design-plan-tools .tools-background { fill: hsl(var(--card)); stroke: hsl(var(--border)); stroke-width: 2; }
.design-plan-tools [role=button] { color: hsl(var(--foreground)); cursor: pointer; }
.design-plan-tools [aria-disabled=true] { opacity: .4; cursor: not-allowed; }
.design-plan-tools [aria-disabled=false]:is(:hover, :focus-visible) rect { fill: hsl(var(--accent)); }
</style>
