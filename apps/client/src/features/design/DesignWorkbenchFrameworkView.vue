<script setup lang="ts">
import { PRODUCT_NAME } from './product-system'
import { RotateCcw } from 'lucide-vue-next'

defineOptions({ inheritAttrs: false })
defineProps<{ ready: boolean }>()
const emit = defineEmits<{ reset: [] }>()
</script>

<template>
  <div class="wb-framework-view" v-bind="$attrs">
    <div class="wb-framework-toolbar">
      <div><strong>{{ PRODUCT_NAME }} 结构预览</strong><span>拖动旋转 · 滚轮缩放 · Home 重置</span></div>
      <button class="wb-reset-view" type="button" :disabled="!ready" @click="emit('reset')"><RotateCcw class="size-3.5" aria-hidden="true" /> 重置视角</button>
    </div>
    <div class="wb-framework-canvas-wrap"><slot /></div>
    <div v-if="ready" class="wb-framework-help">
      <span><i class="wb-key wb-key--frame" aria-hidden="true" />{{ PRODUCT_NAME }} 实体直框与立柱</span>
      <span><i class="wb-key wb-key--connector" aria-hidden="true" />按物料规则生成的连接件</span>
    </div>
  </div>
</template>

<style scoped>
.wb-framework-view { display: flex; min-height: 400px; flex-direction: column; }
.wb-framework-toolbar { display: flex; align-items: center; justify-content: space-between; gap: .8rem; padding: .65rem .9rem; border-bottom: 1px solid hsl(var(--border)); }
.wb-framework-toolbar div { display: grid; gap: .15rem; }
.wb-framework-toolbar strong { font-size: .8rem; font-weight: 600; }
.wb-framework-toolbar span { color: hsl(var(--muted-foreground)); font-size: .7rem; }
.wb-reset-view { display: inline-flex; align-items: center; gap: .3rem; padding: .35rem .55rem; border: 1px solid hsl(var(--border)); border-radius: .4rem; background: hsl(var(--card)); color: hsl(var(--muted-foreground)); font-size: .72rem; cursor: pointer; }
.wb-reset-view:hover { border-color: hsl(var(--primary) / .6); color: hsl(var(--foreground)); background: hsl(var(--muted) / .55); }
.wb-reset-view:disabled { cursor: default; opacity: .5; }
.wb-framework-canvas-wrap { position: relative; height: clamp(400px, 52vw, 540px); overflow: hidden; background: radial-gradient(ellipse at 50% 42%, hsl(var(--background)), hsl(var(--muted))); }
.wb-framework-help { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem 1rem; padding: .55rem .9rem; border-top: 1px solid hsl(var(--border)); color: hsl(var(--muted-foreground)); font-size: .7rem; }
.wb-framework-help span { display: inline-flex; align-items: center; gap: .35rem; }
.wb-key { width: .55rem; height: .55rem; border-radius: .12rem; }
.wb-key--frame { background: #8e9aa0; }
.wb-key--connector { background: #456c67; }
@media (max-width: 560px) { .wb-framework-canvas-wrap { height: 330px; min-height: 280px; } .wb-framework-toolbar { align-items: flex-start; } .wb-framework-toolbar span { max-width: 12rem; } }
</style>
