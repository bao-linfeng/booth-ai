<script setup lang="ts">
import { footprint } from './placement-geometry'
import { planTone } from './plan-colors'
import { archFrame } from './product-system'
import type { PlanBlock, LayoutArch } from './types'

function blockTransform(block: PlanBlock, depth: number) {
  const { cx, cy, angle } = footprint(block)
  return `translate(${cx} ${depth - cy}) rotate(${angle})`
}

function archTransform(wall: PlanBlock, arch: LayoutArch, width: number, depth: number) {
  const frame = archFrame(wall, arch, width, depth)
  const mount = frame.mount(arch.offset)
  return `translate(${mount.x} ${mount.y}) rotate(${frame.angle}) scale(1 ${frame.side})`
}

defineProps<{ preview: { width: number; depth: number; blocks: PlanBlock[] } }>()
</script>

<template>
  <svg :viewBox="`0 0 ${preview.width} ${preview.depth}`">
    <rect :width="preview.width" :height="preview.depth" class="fill-background stroke-border" vector-effect="non-scaling-stroke" />
    <g v-for="(block, index) in preview.blocks" :key="index">
      <rect :transform="blockTransform(block, preview.depth)" :data-plan-tone="planTone(block)"
        :x="-block.width / 2" :y="-block.depth / 2" :width="block.width" :height="block.depth"
        fill="hsl(var(--plan-color))" :class="{ outlined: block.kind === 'fixture' || block.kind === 'door' }" />
      <rect v-for="(arch, i) in block.arches" :key="i" :width="arch.span" :height="arch.reach"
        :transform="archTransform(block, arch, preview.width, preview.depth)"
        fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-opacity=".7" stroke-dasharray="3 2" vector-effect="non-scaling-stroke" />
    </g>
  </svg>
</template>

<style scoped>
.outlined { fill-opacity: .36; stroke: hsl(var(--plan-color)); vector-effect: non-scaling-stroke; }
</style>
