<script setup lang="ts">
defineSlots<{ default(): unknown }>()
</script>

<template>
  <div class="wb-art-view">
    <div class="wb-art-canvas-wrap"><slot /></div>
  </div>
</template>

<style scoped>
.wb-art-view { display: flex; min-width: 0; flex-direction: column; }
.wb-art-canvas-wrap { height: 340px; min-width: 0; overflow: hidden; }
:slotted(canvas) { display: block; width: 100%; height: 100%; }
@media (min-width: 801px) {
  .wb-art-view, .wb-art-canvas-wrap { flex: 1; min-height: 0; }
}
</style>
