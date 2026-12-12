<script setup lang="ts">
import { computed, ref } from 'vue'
import type { LayoutEntity } from './types'

const props = withDefaults(defineProps<{
  widthMm: number
  depthMm: number
  entities: LayoutEntity[]
  selectedId: string | null
  entrance: 'bottom' | 'top' | 'left' | 'right' | 'unknown'
  zoom?: number
}>(), { zoom: 1 })

const emit = defineEmits<{
  select: [id: string]
  move: [payload: { id: string; x: number; y: number }]
}>()

const viewBox = { width: 1000, height: 680 }
const board = computed(() => {
  const maxWidth = 820
  const maxHeight = 500
  const scale = Math.min(maxWidth / props.widthMm, maxHeight / props.depthMm) * props.zoom
  const width = props.widthMm * scale
  const height = props.depthMm * scale
  return { x: (viewBox.width - width) / 2, y: 92 + (maxHeight - height) / 2, width, height, scale }
})
const gridX = computed(() => Array.from({ length: Math.floor(props.widthMm / 500) + 1 }, (_, index) => index * 500))
const gridY = computed(() => Array.from({ length: Math.floor(props.depthMm / 500) + 1 }, (_, index) => index * 500))
const dragging = ref<{ id: string; dx: number; dy: number } | null>(null)
const entranceLabel = computed(() => props.entrance === 'top' ? '↓ 主入口' : props.entrance === 'left' ? '→ 主入口' : props.entrance === 'right' ? '← 主入口' : '↑ 主入口')

function xToScreen(value: number) { return board.value.x + value * board.value.scale }
function yToScreen(value: number) { return board.value.y + (props.depthMm - value) * board.value.scale }
function entityY(entity: LayoutEntity) { return board.value.y + (props.depthMm - entity.y - entity.depth) * board.value.scale }
function entityHeight(entity: LayoutEntity) { return entity.depth * board.value.scale }

function archRect(entity: LayoutEntity, arch: NonNullable<LayoutEntity['arches']>[number]) {
  const scale = board.value.scale
  if (Math.abs(entity.angle ?? (entity.width < entity.depth ? 90 : 0)) === 90) {
    return { x: (entity.x < props.widthMm / 2 ? entity.width : -arch.reach) * scale, y: arch.offset * scale, width: arch.reach * scale, height: arch.span * scale }
  }
  return { x: arch.offset * scale, y: (entity.y > props.depthMm / 2 ? entity.depth : -arch.reach) * scale, width: arch.span * scale, height: arch.reach * scale }
}

function pointerToMm(event: PointerEvent) {
  const svg = event.currentTarget as SVGSVGElement
  const rect = svg.getBoundingClientRect()
  const localX = (event.clientX - rect.left) / rect.width * viewBox.width
  const localY = (event.clientY - rect.top) / rect.height * viewBox.height
  return {
    x: (localX - board.value.x) / board.value.scale,
    y: props.depthMm - (localY - board.value.y) / board.value.scale,
  }
}

function startDrag(entity: LayoutEntity, event: PointerEvent) {
  emit('select', entity.id)
  if (!entity.movable) return
  const point = pointerToMm(event)
  dragging.value = { id: entity.id, dx: point.x - entity.x, dy: point.y - entity.y }
  ;(event.currentTarget as Element).setPointerCapture(event.pointerId)
}

function moveEntity(event: PointerEvent) {
  if (!dragging.value) return
  const entity = props.entities.find(item => item.id === dragging.value?.id)
  if (!entity) return
  const point = pointerToMm(event)
  const x = Math.max(0, Math.min(props.widthMm - entity.width, point.x - dragging.value.dx))
  const y = Math.max(0, Math.min(props.depthMm - entity.depth, point.y - dragging.value.dy))
  emit('move', { id: entity.id, x: Math.round(x / 10) * 10, y: Math.round(y / 10) * 10 })
}

function endDrag(event: PointerEvent) {
  dragging.value = null
  const target = event.currentTarget as Element
  if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId)
}
</script>

<template>
  <svg
    class="fs62-plan-svg"
    viewBox="0 0 1000 680"
    role="img"
    aria-label="FS62 展台平面布局"
    @pointermove="moveEntity"
    @pointerup="endDrag"
    @pointercancel="endDrag"
  >
    <defs>
      <filter id="fs62-plan-shadow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="5" stdDeviation="7" flood-color="#17342d" flood-opacity=".12" />
      </filter>
    </defs>
    <rect class="fs62-plan-surface" x="0" y="0" width="1000" height="680" />
    <g class="fs62-plan-grid">
      <line v-for="x in gridX" :key="`x-${x}`" :x1="xToScreen(x)" :x2="xToScreen(x)" :y1="board.y" :y2="board.y + board.height" />
      <line v-for="y in gridY" :key="`y-${y}`" :x1="board.x" :x2="board.x + board.width" :y1="yToScreen(y)" :y2="yToScreen(y)" />
    </g>
    <rect class="fs62-plan-floor" :x="board.x" :y="board.y" :width="board.width" :height="board.height" filter="url(#fs62-plan-shadow)" />
    <g class="fs62-plan-grid fs62-plan-grid--minor">
      <line v-for="x in gridX" :key="`minor-x-${x}`" :x1="xToScreen(x)" :x2="xToScreen(x)" :y1="board.y" :y2="board.y + board.height" />
      <line v-for="y in gridY" :key="`minor-y-${y}`" :x1="board.x" :x2="board.x + board.width" :y1="yToScreen(y)" :y2="yToScreen(y)" />
    </g>
    <g class="fs62-plan-entities">
      <g
        v-for="entity in entities"
        :key="entity.id"
        :class="['fs62-plan-entity', `fs62-plan-entity--${entity.kind}`, selectedId === entity.id && 'is-selected']"
        :transform="`translate(${xToScreen(entity.x)}, ${entityY(entity)})`"
        @pointerdown.stop="startDrag(entity, $event)"
      >
        <rect v-for="(arch, index) in entity.arches" :key="index" v-bind="archRect(entity, arch)" class="fs62-plan-arch" />
        <rect :width="entity.width * board.scale" :height="entityHeight(entity)" :fill="entity.color" />
        <rect v-if="selectedId === entity.id" class="fs62-plan-entity__selection" :width="entity.width * board.scale" :height="entityHeight(entity)" />
        <text
          v-if="entity.kind === 'fixture' || entity.kind === 'door'"
          :x="entity.width * board.scale / 2"
          :y="entityHeight(entity) / 2"
          text-anchor="middle"
          dominant-baseline="middle"
        >{{ entity.name }}</text>
      </g>
    </g>
    <g class="fs62-plan-dimension fs62-plan-dimension--width">
      <line :x1="board.x" :x2="board.x + board.width" :y1="board.y - 25" :y2="board.y - 25" />
      <line :x1="board.x" :x2="board.x" :y1="board.y - 31" :y2="board.y - 19" />
      <line :x1="board.x + board.width" :x2="board.x + board.width" :y1="board.y - 31" :y2="board.y - 19" />
      <rect :x="board.x + board.width / 2 - 61" :y="board.y - 55" width="122" height="34" rx="6" />
      <text :x="board.x + board.width / 2" :y="board.y - 41" text-anchor="middle">正面宽</text>
      <text class="value" :x="board.x + board.width / 2" :y="board.y - 27" text-anchor="middle">{{ widthMm }} <tspan>mm</tspan></text>
    </g>
    <g class="fs62-plan-dimension fs62-plan-dimension--depth">
      <line :x1="board.x - 22" :x2="board.x - 22" :y1="board.y" :y2="board.y + board.height" />
      <line :x1="board.x - 28" :x2="board.x - 16" :y1="board.y" :y2="board.y" />
      <line :x1="board.x - 28" :x2="board.x - 16" :y1="board.y + board.height" :y2="board.y + board.height" />
      <rect :x="board.x - 87" :y="board.y + board.height / 2 - 17" width="74" height="34" rx="6" />
      <text :x="board.x - 50" :y="board.y + board.height / 2 - 3" text-anchor="middle">进深</text>
      <text class="value" :x="board.x - 50" :y="board.y + board.height / 2 + 12" text-anchor="middle">{{ depthMm }} <tspan>mm</tspan></text>
    </g>
    <text class="fs62-plan-entrance" :x="board.x + board.width / 2" :y="board.y + board.height + 39" text-anchor="middle">{{ entranceLabel }}</text>
    <text class="fs62-plan-note" x="26" y="650">500 mm / 格 · 墙体模数 62 mm</text>
  </svg>
</template>

<style scoped>
.fs62-plan-arch { fill: hsl(var(--primary) / .12); stroke: hsl(var(--primary) / .7); stroke-dasharray: 5 3; }
.fs62-plan-svg { display: block; width: 100%; height: 100%; min-height: 450px; background: hsl(var(--muted) / .28); touch-action: none; user-select: none; }
.fs62-plan-surface { fill: hsl(var(--muted) / .2); }
.fs62-plan-floor { fill: hsl(var(--background)); stroke: hsl(var(--border)); stroke-width: 1.5; }
.fs62-plan-grid line { stroke: hsl(var(--border) / .68); stroke-width: 1; stroke-dasharray: 4 5; }
.fs62-plan-grid--minor line { stroke: hsl(var(--border) / .25); stroke-dasharray: 2 6; }
.fs62-plan-entity { cursor: pointer; }
.fs62-plan-entity--wall rect:first-child { fill: hsl(202 24% 30%); }
.fs62-plan-entity--column rect:first-child { fill: hsl(163 24% 38%); }
.fs62-plan-entity--fixture rect:first-child { fill: hsl(210 40% 88%); stroke: hsl(205 22% 58%); stroke-width: 1.2; }
.fs62-plan-entity--door rect:first-child { fill: hsl(30 60% 90%); stroke: hsl(26 70% 55%); stroke-width: 1.2; }
.fs62-plan-entity text { fill: hsl(200 24% 36%); font-size: 13px; pointer-events: none; }
.fs62-plan-entity__selection { fill: none; stroke: hsl(18 100% 62%); stroke-width: 3; stroke-dasharray: 8 5; vector-effect: non-scaling-stroke; }
.fs62-plan-dimension line { stroke: hsl(162 18% 56%); stroke-width: 1.2; }
.fs62-plan-dimension rect { fill: hsl(var(--card)); stroke: hsl(var(--border)); stroke-width: 1; }
.fs62-plan-dimension text { fill: hsl(164 17% 36%); font-size: 11px; }
.fs62-plan-dimension .value { font-size: 13px; font-weight: 700; }
.fs62-plan-dimension tspan { font-size: 10px; font-weight: 500; }
.fs62-plan-entrance { fill: hsl(18 100% 62%); font-size: 13px; font-weight: 700; }
.fs62-plan-note { fill: hsl(var(--muted-foreground)); font-size: 11px; }
</style>
