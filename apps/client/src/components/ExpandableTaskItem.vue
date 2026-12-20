<script setup lang="ts">
import { ChevronDown } from 'lucide-vue-next'

defineProps<{
  title: string
  details: string
  status: string
  expanded: boolean
  contentId: string
}>()

const emit = defineEmits<{
  toggle: []
}>()
</script>

<template>
  <article class="task-item" :class="{ 'task-item--expanded': expanded }">
    <button
      class="task-item__trigger"
      type="button"
      :aria-expanded="expanded"
      :aria-controls="contentId"
      @click="emit('toggle')"
    >
      <span class="task-item__summary">
        <strong class="task-item__title">{{ title }}</strong>
        <span class="task-item__details">{{ details }}</span>
      </span>
      <span class="task-item__status" role="status">{{ status }}</span>
      <ChevronDown class="task-item__chevron size-4" aria-hidden="true" />
    </button>
    <slot v-if="!expanded" name="preview" />
    <div :id="contentId" v-show="expanded" class="task-item__content">
      <slot />
    </div>
  </article>
</template>

<style scoped>
.task-item { overflow: hidden; border: 1px solid hsl(var(--border)); border-radius: .75rem; background: hsl(var(--card)); }
.task-item--expanded { border-color: hsl(var(--primary) / .45); }
.task-item__trigger { display: flex; width: 100%; align-items: center; gap: 1rem; padding: .9rem 1rem; border: 0; background: transparent; color: hsl(var(--foreground)); text-align: left; cursor: pointer; }
.task-item__trigger:hover { background: hsl(var(--muted) / .45); }
.task-item__trigger:focus-visible { position: relative; z-index: 1; outline: 2px solid hsl(var(--ring)); outline-offset: -2px; }
.task-item__summary { display: flex; min-width: 0; flex: 1; flex-wrap: wrap; align-items: baseline; gap: .25rem .8rem; }
.task-item__title { overflow-wrap: anywhere; font-size: .875rem; font-weight: 600; }
.task-item__details,.task-item__status { color: hsl(var(--muted-foreground)); font-size: .8rem; }
.task-item__status { flex: 0 0 auto; }
.task-item__chevron { flex: 0 0 auto; color: hsl(var(--muted-foreground)); transition: transform .2s ease; }
.task-item--expanded .task-item__chevron { transform: rotate(180deg); }
.task-item__content { padding: 0 1rem 1rem; }
@media (max-width: 520px) {
  .task-item__trigger { flex-wrap: wrap; gap: .45rem .7rem; }
  .task-item__summary { flex-basis: calc(100% - 1.5rem); }
  .task-item__status { margin-left: 0; }
  .task-item__chevron { margin-left: auto; }
}
</style>
