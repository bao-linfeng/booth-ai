<script setup lang="ts">
import type { Layout } from '#/api/core/design/records';

import { computed, useId } from 'vue';

import { Empty } from 'ant-design-vue';

import { planItems } from './layout';

const props = defineProps<{ layout: Layout | null }>();
const gridId = useId();
const items = computed(() => (props.layout ? planItems(props.layout) : []));
const scale = computed(() =>
  props.layout
    ? Math.min(820 / props.layout.width, 440 / props.layout.depth)
    : 1,
);
const w = computed(() => (props.layout?.width ?? 0) * scale.value);
const d = computed(() => (props.layout?.depth ?? 0) * scale.value);
</script>

<template>
  <div v-if="layout" class="space-y-3">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <span>{{ layout.width }} × {{ layout.depth }} × {{ layout.height }} mm</span>
      <span class="text-muted-foreground">墙体 {{ layout.walls.length }} · 展具 {{ layout.fixtures.length }} · 门
        {{ layout.doors.length }} · 柱 {{ layout.columns.length }}</span>
      <span v-if="layout.brief" class="break-all">{{ layout.brief.theme }} {{ layout.brief.decor }}</span>
    </div>
    <svg
      class="plan w-full rounded-lg border bg-muted/30"
      viewBox="0 0 1000 580"
      role="img"
      aria-label="展台平面布局"
    >
      <defs>
        <pattern
          :id="gridId"
          patternUnits="userSpaceOnUse"
          :width="500 * scale"
          :height="500 * scale"
        >
          <path
            :d="`M 0 ${500 * scale} V 0 H ${500 * scale}`"
            fill="none"
            stroke="currentColor"
            stroke-opacity=".22"
            stroke-dasharray="3 5"
          />
        </pattern>
      </defs>
      <g :transform="`translate(${(1000 - w) / 2} ${(580 - d) / 2})`">
        <rect :width="w" :height="d" class="fill-background stroke-border" />
        <rect :width="w" :height="d" :fill="`url(#${gridId})`" />
        <path
          :d="`M0 -12 v-12 m0 6 H${w} m0 -6 v12 M-12 0 h-12 m6 0 V${
            d
          } m-6 0 h12`"
          stroke="#7b9e93"
          fill="none"
        />
        <g text-anchor="middle" fill="currentColor" font-size="13">
          <text :x="w / 2" y="-47">正面宽</text>
          <text :x="w / 2" y="-29" font-weight="600">
            {{ layout.width }} mm
          </text>
          <text x="-54" :y="d / 2 - 4">进深</text>
          <text x="-54" :y="d / 2 + 14" font-weight="600">
            {{ layout.depth }} mm
          </text>
          <text :x="w / 2" :y="d + 39" class="fill-primary" font-weight="600">
            ↑ 主入口
          </text>
        </g>
        <g :transform="`scale(${scale})`">
          <g
            v-for="(item, index) in items"
            :key="index"
            :transform="item.transform"
            :data-plan-tone="item.tone"
          >
            <title>{{ item.name }}</title>
            <rect
              :width="item.width"
              :height="item.depth"
              :class="item.label ? 'outlined' : 'solid'"
              vector-effect="non-scaling-stroke"
            />
            <rect
              v-for="(arch, i) in item.arches"
              :key="i"
              :x="arch.offset"
              :y="arch.y"
              :width="arch.span"
              :height="arch.reach"
              class="fill-primary/10 stroke-primary"
              stroke-dasharray="5 3"
              vector-effect="non-scaling-stroke"
            />
          </g>
        </g>
        <template v-for="(item, index) in items" :key="index">
          <text
            v-if="item.label"
            :x="item.cx * scale"
            :y="item.cy * scale"
            text-anchor="middle"
            dominant-baseline="middle"
            class="label"
            font-size="13"
          >
            {{ item.name }}
          </text>
        </template>
      </g>
    </svg>
  </div>
  <Empty v-else description="暂无布局" />
</template>

<style scoped>
.plan {
  height: clamp(300px, 56vh, 780px);
}

.solid {
  fill: hsl(var(--plan-color));
}

.outlined {
  fill: color-mix(in srgb, hsl(var(--plan-color)) 36%, hsl(var(--background)));
  stroke: hsl(var(--plan-color));
  stroke-width: 1.5;
}

.label {
  pointer-events: none;
  fill: currentcolor;
  stroke: hsl(var(--background));
  stroke-width: 2px;
  paint-order: stroke;
}

[data-plan-tone='standard'] {
  --plan-color: 207 24% 35%;
}

[data-plan-tone='thick'] {
  --plan-color: 255 16% 49%;
}

[data-plan-tone='bare'] {
  --plan-color: 173 25% 40%;
}

[data-plan-tone='column'] {
  --plan-color: 12 27% 48%;
}

[data-plan-tone='door'] {
  --plan-color: 22 36% 53%;
}

[data-plan-tone='display'] {
  --plan-color: 205 34% 54%;
}

[data-plan-tone='counter'] {
  --plan-color: 39 42% 55%;
}

[data-plan-tone='meeting'] {
  --plan-color: 148 24% 46%;
}

[data-plan-tone='other'] {
  --plan-color: 288 17% 55%;
}
</style>
