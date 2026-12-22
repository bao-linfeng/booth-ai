<script setup lang="ts">
import { LayoutPanelLeft } from 'lucide-vue-next'

defineProps<{ hint?: string }>()
</script>

<template>
  <section class="design-preview" aria-labelledby="design-preview-title">
    <header class="preview-header">
      <h2 id="design-preview-title"><LayoutPanelLeft class="size-4" aria-hidden="true" /> 方案预览</h2>
      <div class="flex flex-wrap items-center gap-3">
        <span v-if="hint" class="preview-hint">{{ hint }}</span>
        <slot name="tools" />
      </div>
    </header>
    <slot />
    <div class="preview-summary"><slot name="summary" /></div>
    <slot name="footer" />
  </section>
</template>

<style scoped>
.design-preview { display: flex; min-width: 0; min-height: 0; flex-direction: column; overflow: hidden; border: 1px solid hsl(var(--border)); border-radius: .75rem; background: hsl(var(--card)); }
.preview-header,.preview-summary { display: flex; flex: none; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .7rem; }
.preview-header { min-height: 3.2rem; padding: .35rem 1rem; border-bottom: 1px solid hsl(var(--border)); }
.preview-header h2 { display: flex; align-items: center; gap: .4rem; margin: 0; font-size: .88rem; font-weight: 600; }
.preview-hint,.preview-summary { color: hsl(var(--muted-foreground)); font-size: .75rem; }
.preview-summary { min-height: 2.5rem; padding: .4rem .8rem; border-top: 1px solid hsl(var(--border)); }
</style>
