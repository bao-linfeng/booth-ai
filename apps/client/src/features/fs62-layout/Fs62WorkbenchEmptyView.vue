<script setup lang="ts">
import { Grid3x3 } from 'lucide-vue-next'

defineProps<{ view: 'orbit' | 'visual' }>()
</script>

<template>
  <div class="wb-view-empty" role="status">
    <Grid3x3 class="wb-empty-icon" aria-hidden="true" />
    <p v-if="view === 'orbit'">生成带三维模型的效果图后，可在此旋转查看。</p>
    <p v-else>完成平面设置后，点击「生成效果图」查看三维渲染。</p>
  </div>
</template>

<style scoped>
.wb-view-empty { display: flex; min-height: 320px; flex-direction: column; align-items: center; justify-content: center; gap: 1rem; padding: 3rem 2rem; color: hsl(var(--muted-foreground)); text-align: center; }
.wb-empty-icon { width: 2.5rem; height: 2.5rem; opacity: .4; }
</style>
