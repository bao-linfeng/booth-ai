<script setup lang="ts">
defineProps<{ ready: boolean }>()
</script>

<template>
  <div class="wb-framework-view">
    <div class="wb-framework-canvas-wrap"><slot /></div>
    <div v-if="ready" class="wb-framework-help">
      <span><i class="wb-key wb-key--frame" aria-hidden="true" />实体直框与立柱</span>
      <span><i class="wb-key wb-key--connector" aria-hidden="true" />按物料规则生成的连接件</span>
    </div>
  </div>
</template>

<style scoped>
.wb-framework-view { display: flex; min-height: 400px; flex-direction: column; }
.wb-framework-canvas-wrap { position: relative; height: clamp(400px, 52vw, 540px); overflow: hidden; background: radial-gradient(ellipse at 50% 42%, hsl(var(--background)), hsl(var(--muted))); }
.wb-framework-help { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem 1rem; padding: .55rem .9rem; border-top: 1px solid hsl(var(--border)); color: hsl(var(--muted-foreground)); font-size: .7rem; }
.wb-framework-help span { display: inline-flex; align-items: center; gap: .35rem; }
.wb-key { width: .55rem; height: .55rem; border-radius: .12rem; }
.wb-key--frame { background: #8e9aa0; }
.wb-key--connector { background: #456c67; }
@media (max-width: 560px) { .wb-framework-canvas-wrap { height: 330px; min-height: 280px; } }
@media (min-width: 801px) {
  .wb-framework-view, .wb-framework-canvas-wrap { flex: 1; min-height: 0; }
}
</style>
