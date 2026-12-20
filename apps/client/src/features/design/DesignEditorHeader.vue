<script lang="ts">
export const VIEW_TABS = [
  { id: 'plan', label: '平面布局', description: '编辑墙体与展具' },
  { id: 'art', label: '展台画面', description: '逐面编辑背景与标识' },
  { id: 'visual', label: '效果预览', description: '查看多视角效果图' },
  { id: 'orbit', label: '360° 查看', description: '旋转查看展台模型' },
  { id: 'framework', label: '结构预览', description: '查看框架与连接结构' },
  { id: 'bom', label: '物料清单', description: '查看用量与导出 Excel' },
] as const
export type ViewTab = typeof VIEW_TABS[number]['id']
</script>

<script setup lang="ts">
import { PRODUCT_NAME } from './product-system'
import { ArrowLeft, Check, LoaderCircle, Save } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { useReturnLink } from '@/router/return-link'
import { useDesign } from './design'

defineProps<{ active: ViewTab; saving: boolean; saveSuccess: boolean; revision?: number }>()
defineEmits<{ select: [view: ViewTab]; save: [] }>()
const { session, name, synced, cache } = useDesign()
const back = useReturnLink('/')
const groups = [
  { label: '设计编辑', tabs: VIEW_TABS.slice(0, 2) },
  { label: '效果查看', tabs: VIEW_TABS.slice(2, 4) },
  { label: '生产资料', tabs: VIEW_TABS.slice(4) },
]
const { config } = session.draft
</script>

<template>
  <header class="mb-4 flex flex-wrap items-end justify-between gap-4">
    <div class="min-w-0">
      <RouterLink :to="back.to" class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" @click="cache()">
        <ArrowLeft class="size-4" aria-hidden="true" /> {{ back.label || '返回展台设计' }}
      </RouterLink>
      <h1 class="my-1 break-words text-2xl font-semibold tracking-tight sm:text-3xl">{{ name() }}</h1>
      <p class="text-sm text-muted-foreground">
        {{ PRODUCT_NAME }} 标准展台 · {{ config.width }} × {{ config.depth }} m · {{ Number((config.width * config.depth).toFixed(2)) }} ㎡ ·
        <span role="status">{{ saving ? '保存中…' : synced ? (revision ? '已保存 · v' + revision : '已同步') : '未同步' }}</span>
      </p>
    </div>
    <div class="flex flex-wrap gap-2">
      <slot />
      <Button type="button" variant="outline" size="sm" :disabled="saving" aria-live="polite" @click="$emit('save')">
        <LoaderCircle v-if="saving" class="size-4 animate-spin" aria-hidden="true" />
        <Check v-else-if="saveSuccess && synced" class="size-4 text-success" aria-hidden="true" />
        <Save v-else class="size-4" aria-hidden="true" />
        {{ saving ? '保存中…' : saveSuccess && synced ? '保存成功' : '保存方案' }}
      </Button>
    </div>
  </header>
  <nav class="mb-3 grid gap-3 lg:grid-cols-3" aria-label="展台设计视图">
    <div v-for="group in groups" :key="group.label" class="grid grid-cols-2 gap-2">
      <h2 class="col-span-2 text-xs font-medium text-muted-foreground">{{ group.label }}</h2>
      <button v-for="tab in group.tabs" :key="tab.id" type="button" :aria-pressed="active === tab.id"
        class="grid gap-1 rounded-lg border bg-card px-3 py-2 text-left text-sm font-semibold hover:bg-muted aria-pressed:border-warning aria-pressed:bg-warning/10"
        @click="$emit('select', tab.id)">
        <span>{{ tab.label }}</span>
        <small class="font-normal text-muted-foreground">{{ tab.description }}</small>
      </button>
    </div>
  </nav>
</template>
