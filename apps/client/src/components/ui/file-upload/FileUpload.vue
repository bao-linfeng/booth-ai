<script setup lang="ts">
import { computed, ref } from 'vue'
import { Upload } from 'lucide-vue-next'

const props = withDefaults(defineProps<{
  accept?: string
  disabled?: boolean
  label: string
  hint?: string
  multiple?: boolean
  maxFiles?: number
}>(), {
  accept: undefined,
  disabled: false,
  hint: undefined,
  multiple: false,
  maxFiles: undefined,
})

const emit = defineEmits<{
  select: [files: File[]]
}>()

const inputEl = ref<HTMLInputElement | null>(null)
const dragging = ref(false)
const maxFiles = computed(() => Math.max(1, Math.floor(props.maxFiles ?? (props.multiple ? Number.POSITIVE_INFINITY : 1))))

function limitFiles(files: File[]) {
  return files.slice(0, maxFiles.value)
}

function openPicker() {
  inputEl.value?.click()
}

function onChange(event: Event) {
  const el = event.target as HTMLInputElement
  const files = Array.from(el.files ?? [])
  if (!files.length) return
  emit('select', limitFiles(files))
  el.value = ''
}

function onDragOver(event: DragEvent) {
  event.preventDefault()
  if (!props.disabled) dragging.value = true
}

function onDragLeave(event: DragEvent) {
  const target = event.relatedTarget as Node | null
  if (target && (event.currentTarget as HTMLElement).contains(target)) return
  dragging.value = false
}

function onDrop(event: DragEvent) {
  event.preventDefault()
  dragging.value = false
  if (props.disabled) return
  const all = Array.from(event.dataTransfer?.files ?? [])
  const files = limitFiles(all)
  if (files.length) emit('select', files)
}
</script>

<template>
  <button
    type="button"
    :disabled="disabled"
    :aria-label="label"
    class="relative flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-lg border border-dashed px-4 py-6 text-center transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
    :class="dragging
      ? 'border-primary bg-primary/5 text-primary'
      : 'border-input text-muted-foreground hover:border-primary/50 hover:bg-accent/30'"
    @click="openPicker"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <input
      ref="inputEl"
      class="sr-only"
      type="file"
      :multiple="multiple || maxFiles > 1"
      :accept="accept"
      :disabled="disabled"
      @change="onChange"
    />
    <Upload class="size-5 transition-colors" aria-hidden="true" />
    <span class="text-sm font-medium text-foreground">{{ label }}</span>
    <span v-if="hint" class="text-xs leading-snug">{{ hint }}</span>
  </button>
</template>
