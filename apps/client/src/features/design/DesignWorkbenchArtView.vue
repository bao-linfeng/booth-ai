<script setup lang="ts">
defineProps<{ spec: string; face: string }>()
</script>

<template>
  <div class="wb-art-view">
    <div class="wb-art-label">
      <span>{{ face }} · 内侧</span>
      <span class="wb-art-spec">{{ spec }}</span>
    </div>
    <div class="wb-art-canvas-wrap"><slot /></div>
  </div>
</template>

<style scoped>
.wb-art-view { display: flex; min-width: 0; flex-direction: column; }
.wb-art-label { display: flex; align-items: center; justify-content: space-between; padding: .5rem .8rem; border-bottom: 1px solid hsl(var(--border)); font-size: .78rem; }
.wb-art-spec { color: hsl(var(--muted-foreground)); }
.wb-art-canvas-wrap { height: 340px; min-width: 0; overflow: hidden; }
:slotted(canvas) { display: block; width: 100%; height: 100%; }
@media (min-width: 801px) {
  .wb-art-view, .wb-art-canvas-wrap { flex: 1; min-height: 0; }
}
</style>
