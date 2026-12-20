<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ImageOff } from 'lucide-vue-next'

const props = defineProps<{
  images?: { src: string; label: string }[]
  background?: boolean
}>()
const emit = defineEmits<{ load: []; preview: [src: string] }>()
const { t } = useI18n()
const strip = ref<HTMLElement>()
const failed = ref(new Set<string>())

let observer: IntersectionObserver | undefined
onMounted(() => {
  if (props.images || !strip.value) return
  if (typeof IntersectionObserver === 'undefined') return emit('load')
  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      observer?.disconnect()
      emit('load')
    }
  }, { rootMargin: '300px' })
  observer.observe(strip.value)
})
onUnmounted(() => observer?.disconnect())
</script>

<template>
  <div v-if="!images || images.length" ref="strip" class="grid gap-2 px-4 pb-4"
    :class="background ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'">
    <template v-if="images">
      <button v-for="{ src, label } in images" :key="src" type="button"
        class="group relative flex aspect-video items-center justify-center overflow-hidden rounded-md bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        :disabled="failed.has(src)" :aria-label="label + ' · ' + t('designStudio.enlargeResult')" @click="emit('preview', src)">
        <ImageOff v-if="failed.has(src)" class="size-5 text-muted-foreground" />
        <img v-else :src="src" :alt="label" loading="lazy" decoding="async"
          class="absolute inset-0 size-full object-contain motion-safe:transition-transform group-hover:scale-105"
          @error="failed.add(src)" />
        <span class="absolute bottom-1 left-1 rounded bg-card/90 px-1.5 py-0.5 text-xs">{{ label }}</span>
      </button>
    </template>
    <template v-else>
      <div v-for="i in 4" :key="i" class="aspect-video rounded-md bg-muted motion-safe:animate-pulse" />
    </template>
  </div>
</template>
