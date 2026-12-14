<script setup lang="ts">
defineProps<{ spec: string; face: string }>()
const emit = defineEmits<{ download: [] }>()
</script>

<template>
  <div class="wb-art-view">
    <div class="wb-art-label">
      <span>{{ face }} · 内侧</span>
      <span class="wb-art-spec">{{ spec }}</span>
    </div>
    <div class="wb-art-canvas-wrap"><slot /></div>
    <div class="wb-art-foot"><button type="button" class="wb-text-btn" @click="emit('download')">↓ 下载本面预览稿</button></div>
  </div>
</template>

<style scoped>
.wb-art-view { display: flex; min-width: 0; flex-direction: column; }
.wb-art-label { display: flex; align-items: center; justify-content: space-between; padding: .5rem .8rem; border-bottom: 1px solid hsl(var(--border)); font-size: .78rem; }
.wb-art-spec { color: hsl(var(--muted-foreground)); }
.wb-art-canvas-wrap { height: 340px; min-width: 0; overflow: hidden; }
.wb-art-foot { display: flex; gap: .5rem; padding: .4rem .8rem; border-top: 1px solid hsl(var(--border)); }
:slotted(canvas) { display: block; width: 100%; height: 100%; }
.wb-text-btn { display: inline-flex; align-items: center; gap: .25rem; padding: 0; border: 0; background: none; color: hsl(var(--primary)); font-size: .78rem; cursor: pointer; }
</style>
