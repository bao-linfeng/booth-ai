<script setup lang="ts">
import { computed } from 'vue'
import { Download, LoaderCircle } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import DesignPreviewPanel from './DesignPreviewPanel.vue'
import type { DesignBomPreview, DesignBomRow } from '@/services/api/design/bom'

const props = defineProps<{
  width: number
  depth: number
  result: DesignBomPreview | null
  previousPreview: DesignBomPreview | null
  error: string
  exportError: string
  downloading: boolean
  revision?: number
}>()
const emit = defineEmits<{ download: []; retry: [] }>()

const errorIssues = computed(() =>
  (props.result?.issues ?? []).filter(issue => issue.severity === 'error'),
)

const changes = computed(() => {
  const before = props.previousPreview
  const after = props.result
  if (!before || !after) return []
  const totals = new Map<string, { label: string; unit: string; before: number; after: number }>()
  function add(rows: DesignBomRow[], side: 'before' | 'after') {
    for (const { name, sku, spec, qty, unit } of rows) {
      const key = JSON.stringify([sku, name, spec, unit])
      const entry = totals.get(key) ?? { label: [name, sku, spec].filter(Boolean).join(' · '), unit, before: 0, after: 0 }
      entry[side] += qty
      totals.set(key, entry)
    }
  }
  add(before.rows, 'before')
  add(after.rows, 'after')
  if (before.heightMm !== after.heightMm) {
    totals.set('height', { label: '总高', unit: 'mm', before: before.heightMm, after: after.heightMm })
  }
  return [...totals.values()].filter(item => item.before !== item.after)
})

const groups = computed(() => {
  const grouped = new Map<string, DesignBomRow[]>()
  for (const row of props.result?.rows ?? []) {
    const group = grouped.get(row.group)
    if (group) group.push(row)
    else grouped.set(row.group, [row])
  }
  return grouped
})
</script>

<template>
  <DesignPreviewPanel>
    <template #tools>
      <Button type="button" variant="outline" size="sm" :disabled="!result || downloading" @click="emit('download')">
        <Download class="size-4" aria-hidden="true" /> {{ downloading ? '正在导出…' : previousPreview && result ? '确认并下载 Excel' : '下载 Excel' }}
      </Button>
    </template>

    <div class="bom-panel p-4" :aria-busy="!result && !error">
      <p v-if="!result && !error" class="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <LoaderCircle class="size-4 motion-safe:animate-spin" aria-hidden="true" /> 正在计算物料清单…
      </p>
      <div v-if="error" class="flex flex-wrap items-center gap-3 rounded-md border p-3 text-sm">
        <p role="alert">{{ error }}</p>
        <Button size="sm" variant="outline" @click="emit('retry')">重新计算</Button>
      </div>
      <p v-if="exportError" class="mb-2 text-sm text-destructive" role="alert">{{ exportError }}</p>
      <div v-if="previousPreview && result" role="alert" class="mb-3 rounded-md border bg-muted p-3 text-sm">
        <p class="font-medium">算量规则已更新，尚未导出。请核对新清单后确认下载。</p>
        <p>{{ previousPreview.productSystemCode }} · 规则 v{{ previousPreview.ruleVersion }} · {{ previousPreview.engineVersion }}
          → {{ result.productSystemCode }} · 规则 v{{ result.ruleVersion }} · {{ result.engineVersion }}</p>
        <ul v-if="changes.length" class="mt-1 list-disc space-y-1 pl-5">
          <li v-for="(item, index) in changes" :key="index">{{ item.label }} · {{ item.before }} → {{ item.after }} {{ item.unit }}</li>
        </ul>
        <p v-else>物料数量和总高未变化。</p>
      </div>
      <div
        v-if="errorIssues.length"
        class="mb-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
        role="alert"
      >
        <p class="font-medium">以下部件暂未计入物料清单。方案可以保存，生成或导出清单前请先调整设计。</p>
        <ul class="mt-1 list-disc space-y-1 pl-5">
          <li v-for="(issue, index) in errorIssues" :key="index">{{ issue.message }}</li>
        </ul>
      </div>
      <template v-if="result">
        <div class="max-w-full overflow-auto rounded-md border focus-visible:ring-2 focus-visible:ring-ring" role="region" tabindex="0" aria-label="方案物料与规格">
          <table class="w-full min-w-[40rem] text-left text-sm" aria-label="方案物料与规格">
            <thead class="bg-muted">
              <tr><th scope="col">物料</th><th scope="col">料号</th><th scope="col">规格</th><th scope="col">数量</th></tr>
            </thead>
            <tbody v-for="[group, rows] in groups" :key="group">
              <tr><th colspan="4" scope="rowgroup" class="bg-muted/60 font-medium">{{ group }}</th></tr>
              <tr v-for="(row, index) in rows" :key="index" class="border-t border-border/60">
                <td>{{ row.name }}</td><td class="whitespace-nowrap tabular-nums">{{ row.sku || '—' }}</td>
                <td class="text-muted-foreground">{{ row.spec }}</td><td class="whitespace-nowrap tabular-nums"><strong>{{ row.qty }}</strong> {{ row.unit }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>

    <template #summary>
      <div class="bom-summary" aria-live="polite">
        <span>{{ Math.round(width * 1000) }} × {{ Math.round(depth * 1000) }} mm</span>
        <template v-if="result">
          <span>{{ result.productSystemCode }} · 规则 v{{ result.ruleVersion }}</span>
          <span>总高 {{ result.heightMm }} mm</span>
          <span>{{ result.walls }} 道墙</span>
          <span>{{ result.frames }} 片实体框</span>
          <span v-if="result.columns">{{ result.columns }} 根立柱</span>
          <span>{{ result.fixtures }} 件展具</span>
          <span v-if="result.doors">{{ result.doors }} 樘门</span>
          <span v-if="result.arches">{{ result.arches }} 处拱形</span>
          <span>地毯净面积 {{ result.area }} m²</span>
        </template>
      </div>
      <span v-if="revision">已保存 · v{{ revision }}</span>
    </template>
  </DesignPreviewPanel>
</template>

<style scoped>
.bom-summary { display: flex; flex-wrap: wrap; row-gap: .25rem; }
.bom-summary span { white-space: nowrap; }
.bom-summary span + span::before { content: '·'; margin-inline: .35rem; }
.bom-panel { min-width: 0; min-height: 10rem; }
@media (min-width: 801px) {
  .bom-panel { display: flex; flex: 1; flex-direction: column; min-height: 0; overflow: auto; }
  .bom-panel thead { position: sticky; top: 0; }
}
.bom-panel strong { color: hsl(var(--foreground)); }
.bom-panel th, .bom-panel td { padding: .48rem .65rem; }
.bom-panel th, .bom-panel td { overflow-wrap: anywhere; }
.bom-panel thead th:first-child { width: 28%; }
.bom-panel thead th:nth-child(2) { width: 28%; }
.bom-panel thead th:nth-child(3) { width: 30%; }
.bom-panel thead th:last-child { width: 14%; }
</style>
