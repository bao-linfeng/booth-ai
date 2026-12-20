<script setup lang="ts">
import type { Layout } from '#/api/core/design/records';

import { Empty } from 'ant-design-vue';

import { wallTransform } from './layout';

defineProps<{ layout: Layout | null }>();
</script>

<template>
  <template v-if="layout">
    <p>
      {{ layout.width }} × {{ layout.depth }} × {{ layout.height }} mm · 墙体
      {{ layout.walls.length }} · 展具 {{ layout.fixtures.length }} · 门
      {{ layout.doors.length }} · 柱
      {{ layout.columns.length }}
    </p>
    <p v-if="layout.brief">{{ layout.brief.theme }} {{ layout.brief.decor }}</p>
    <svg
      class="mx-auto h-[50vh] w-full"
      :viewBox="`-100 -100 ${layout.width + 200} ${layout.depth + 200}`"
      aria-label="展台平面示意图"
    >
      <rect
        :width="layout.width"
        :height="layout.depth"
        fill="#f1f5f9"
        stroke="#94a3b8"
        stroke-width="12"
      />
      <rect
        v-for="(w, i) in layout.walls"
        :key="`w${i}`"
        :transform="wallTransform(w)"
        :width="w.length"
        :height="w.thickness"
        fill="#334155"
      >
        <title>{{ w.name }}</title>
      </rect>
      <rect
        v-for="(f, i) in layout.fixtures"
        :key="`f${i}`"
        :x="f.x"
        :y="f.y"
        :width="f.width"
        :height="f.depth"
        fill="#60a5fa"
      >
        <title>{{ f.name }}</title>
      </rect>
      <circle
        v-for="(p, i) in layout.columns"
        :key="`p${i}`"
        :cx="p.x"
        :cy="p.y"
        r="70"
        fill="#64748b"
      >
        <title>{{ p.name }}</title>
      </circle>
      <circle
        v-for="(d, i) in layout.doors"
        :key="`d${i}`"
        :cx="d.x"
        :cy="d.y"
        r="90"
        fill="#f59e0b"
      >
        <title>{{ d.name }}</title>
      </circle>
    </svg>
    <p class="text-center text-sm">
      平面示意 · 深灰为墙体，蓝色为展具，灰点为柱，橙点为门
    </p>
  </template>
  <Empty v-else description="暂无布局" />
</template>
