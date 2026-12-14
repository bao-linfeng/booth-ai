<script setup lang="ts">
import { computed } from 'vue'
import { Download, LoaderCircle } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import type { Fs62Bom, Fs62BomRow } from '@/services/api/fs62-bom'

const props = defineProps<{
  result: Fs62Bom | null
  error: string
  exportError: string
  downloading: boolean
  revision?: number
}>()
const emit = defineEmits<{ download: []; retry: [] }>()

const groups = computed(() => {
  const grouped = new Map<string, Fs62BomRow[]>()
  for (const row of props.result?.rows ?? []) {
    const group = grouped.get(row.group)
    if (group) group.push(row)
    else grouped.set(row.group, [row])
  }
  return grouped
})
</script>

<template>
  <div class="bom-panel p-4" :aria-busy="!result && !error">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div v-if="result" class="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted-foreground" aria-live="polite">
        <span><strong>{{ result.frames }}</strong> 片实体框</span>
        <span v-if="result.columns"><strong>{{ result.columns }}</strong> 根立柱</span>
        <span><strong>{{ result.fixtures }}</strong> 件展具</span>
        <span><strong>{{ result.area }}</strong> m² 地毯净面积</span>
        <span v-if="revision" class="text-xs">已保存 · v{{ revision }}</span>
      </div>
      <p v-else-if="!error" class="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <LoaderCircle class="size-4 motion-safe:animate-spin" aria-hidden="true" /> 正在计算方案清单…
      </p>
      <Button variant="outline" size="sm" class="ml-auto" :disabled="!result || downloading" @click="emit('download')">
        <Download class="size-4" aria-hidden="true" /> {{ downloading ? '正在导出…' : '下载 Excel' }}
      </Button>
    </div>
    <div v-if="error" class="flex flex-wrap items-center gap-3 rounded-md border p-3 text-sm">
      <p role="alert">{{ error }}</p>
      <Button size="sm" variant="outline" @click="emit('retry')">重新计算</Button>
    </div>
    <p v-if="exportError" class="mb-2 text-sm text-destructive" role="alert">{{ exportError }}</p>
    <template v-if="result">
      <div class="rounded-md border" role="region" aria-label="方案物料与规格">
        <table class="w-full text-left text-sm" aria-label="方案物料与规格">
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
      <details class="mt-3 text-sm text-muted-foreground">
        <summary class="cursor-pointer font-medium text-foreground">待核对项目（{{ result.notes.length }}）</summary>
        <ul class="ml-5 mt-2 list-disc space-y-1"><li v-for="note in result.notes" :key="note">{{ note }}</li></ul>
      </details>
    </template>
  </div>
</template>

<style scoped>
.bom-panel { min-width: 0; min-height: 10rem; }
.bom-panel strong { color: hsl(var(--foreground)); }
.bom-panel table { table-layout: fixed; }
.bom-panel th, .bom-panel td { padding: .48rem .65rem; }
.bom-panel th, .bom-panel td { overflow-wrap: anywhere; }
.bom-panel th:first-child { width: 34%; }
.bom-panel th:nth-child(2) { width: 23%; }
.bom-panel th:nth-child(3) { width: 31%; }
.bom-panel th:last-child { width: 12%; }
</style>
