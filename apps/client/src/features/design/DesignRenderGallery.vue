<script setup lang="ts">
import { computed, ref } from 'vue'
import { Download, LoaderCircle, ZoomIn } from 'lucide-vue-next'
import ImageLightbox from '@/components/ImageLightbox.vue'
import { Button } from '@/components/ui/button'
import { downloadDesignRender, getDesignModelJob, type DesignRenderView } from '@/services/api/design/model-jobs'

const props = defineProps<{
  jobId: string
  images: Partial<Record<DesignRenderView, string>>
}>()
const camera = defineModel<DesignRenderView>({ required: true })
const views = [
  { id: 'front', label: '正面平视' },
  { id: 'left', label: '左前 45° 低机位' },
  { id: 'right', label: '右侧鸟瞰' },
] as const
type View = typeof views[number]
const available = computed(() => views.filter(view => props.images[view.id]))
const current = computed(() => available.value.find(view => view.id === camera.value) ?? available.value[0])
const preview = ref<{ view: View; src: string; retried: boolean; failed: boolean }>()
const downloading = ref<DesignRenderView>()
const downloadError = ref('')

function openPreview(view: View) {
  const src = props.images[view.id]
  if (src) preview.value = { view, src, retried: false, failed: false }
}

async function refreshPreview() {
  const image = preview.value
  if (!image) return
  if (!image.retried) {
    image.retried = true
    try {
      const job = await getDesignModelJob(props.jobId)
      const src = job.previews?.[image.view.id]
      if (src && src !== image.src) {
        image.src = src
        return
      }
    } catch { /* 刷新失败时在预览弹窗内提示 */ }
  }
  image.failed = true
}

async function download(view: View) {
  if (downloading.value) return
  downloading.value = view.id
  downloadError.value = ''
  try {
    await downloadDesignRender(props.jobId, view.id)
  } catch {
    downloadError.value = view.label + '效果图下载失败，请重试。'
  } finally {
    downloading.value = undefined
  }
}
</script>

<template>
  <button v-if="current" type="button" class="wb-render-stage" :aria-label="'查看' + current.label + '原图'" @click="openPreview(current)">
    <img :src="images[current.id]" :alt="current.label">
  </button>
  <div class="wb-render-cameras" role="group" aria-label="选择效果图视角">
    <div v-for="view in available" :key="view.id" class="render-card">
      <button type="button" class="render-select" :aria-pressed="current?.id === view.id" @click="camera = view.id">
        <img :src="images[view.id]" alt="">
        <span>{{ view.label }}</span>
      </button>
      <div class="render-actions">
        <Button type="button" variant="outline" size="icon" class="size-8" title="预览原图" :aria-label="'预览' + view.label + '原图'" @click="openPreview(view)">
          <ZoomIn aria-hidden="true" />
        </Button>
        <Button type="button" variant="outline" size="icon" class="size-8" title="下载效果图" :aria-label="'下载' + view.label + '效果图'" :disabled="!!downloading" :aria-busy="downloading === view.id" @click="download(view)">
          <LoaderCircle v-if="downloading === view.id" class="animate-spin" aria-hidden="true" />
          <Download v-else aria-hidden="true" />
        </Button>
      </div>
    </div>
  </div>
  <p v-if="downloadError" class="text-sm text-destructive" role="alert">{{ downloadError }}</p>
  <ImageLightbox
    :open="!!preview" :src="preview?.src" :alt="preview?.view.label" :title="preview?.view.label" description="展台效果图原图"
    :image-error="preview?.failed" @image-error="refreshPreview"
    @update:open="open => { if (!open) preview = undefined }"
  />
</template>

<style scoped>
.wb-render-stage { width: 100%; aspect-ratio: 1; max-height: 68vh; overflow: hidden; border-radius: .55rem; background: hsl(var(--muted) / .2); cursor: zoom-in; }
.wb-render-stage img, .render-select img { display: block; width: 100%; height: 100%; object-fit: contain; }
.wb-render-cameras { --thumb-height: clamp(4rem, 10vw, 8rem); display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; }
.render-card { position: relative; display: flex; flex-direction: column; }
.render-select { display: grid; flex: 1; grid-template-rows: var(--thumb-height) auto; align-items: start; gap: .3rem; padding: .35rem; border: 1px solid hsl(var(--border)); border-radius: .45rem; background: hsl(var(--card)); color: hsl(var(--muted-foreground)); font-size: .68rem; }
.render-select[aria-pressed="true"] { border-color: hsl(var(--primary)); color: hsl(var(--foreground)); }
.render-select img { background: hsl(var(--muted) / .2); }
.render-actions { position: absolute; top: .5rem; right: .5rem; display: flex; justify-content: center; gap: .25rem; }
@media (min-width: 801px) {
  .wb-render-stage { min-height: 0; height: 100%; aspect-ratio: auto; }
  .wb-render-cameras { --thumb-height: clamp(3rem, min(7dvh, 5vw), 6rem); }
}
@media (max-width: 800px) {
  .render-actions { position: static; margin-top: .25rem; }
}
</style>
