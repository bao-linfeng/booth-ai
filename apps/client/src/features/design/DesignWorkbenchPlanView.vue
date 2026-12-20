<script setup lang="ts">
defineOptions({ inheritAttrs: false })
</script>

<template>
  <div class="wb-plan-view"><slot /></div>
</template>

<style scoped>
.wb-plan-view { position: relative; min-height: 380px; height: 400px; }
:slotted(canvas) { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
</style>
