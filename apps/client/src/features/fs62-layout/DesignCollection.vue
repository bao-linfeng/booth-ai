<script setup lang="ts">
import { editorPath } from '@/router/editor'
import { computed, ref, watch } from 'vue'
import { activeDesignId } from '@/features/fs62-layout/design'
import { listDesigns } from '@/services/api/fs62-designs'
import { useAuthStore } from '@/stores/auth'
import { ArrowRight, Box } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'

const props = defineProps<{ recent?: boolean; from?: string }>()
const { t } = useI18n()
const auth = useAuthStore()
const localId = computed(() => activeDesignId(auth.currentUser?.id))
const page = ref(1)
const pageSize = props.recent ? 3 : 10
watch(() => auth.currentUser?.id, () => { page.value = 1 })
function hasLocalDraft(key: string) {
  try { return Boolean(localStorage.getItem(key)) } catch { return false }
}
const designs = ref<Awaited<ReturnType<typeof listDesigns>>>()
const failed = ref(false)
const retry = ref(0)
watch([() => auth.currentUser?.id, page, retry], async ([owner], _, cleanup) => {
  let cancelled = false
  cleanup(() => { cancelled = true })
  designs.value = undefined
  failed.value = false
  if (!owner) return
  try {
    const result = await listDesigns(page.value, pageSize)
    if (!cancelled) designs.value = result
  } catch { if (!cancelled) failed.value = true }
}, { immediate: true })
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap gap-3 text-sm text-primary empty:hidden">
      <RouterLink v-if="localId" :to="{ path: editorPath(localId), query: { view: 'layout', from } }">{{ t('aiWorkbench.localDesign') }}</RouterLink>
      <RouterLink v-if="hasLocalDraft('fs62.layout.draft.v1')" :to="{ path: '/editor/new', query: { view: 'layout', legacy: 'layout', from } }">{{ t('aiWorkbench.oldLayout') }}</RouterLink>
      <RouterLink v-if="hasLocalDraft('fs62.workbench.draft.v1')" :to="{ path: '/editor/new', query: { view: 'art', legacy: 'workbench', from } }">{{ t('aiWorkbench.oldArtwork') }}</RouterLink>
    </div>
    <RouterLink v-if="!auth.currentUser" :to="{ path: '/login', query: { redirect: $route.fullPath } }" >{{ t('aiWorkbench.login') }}</RouterLink>
    <Button v-else-if="failed" variant="outline" @click="retry++">{{ t('aiWorkbench.retry') }}</Button>
    <template v-else-if="designs">
      <p v-if="!designs.items.length" class="text-muted-foreground">{{ t('aiWorkbench.empty') }}</p>
      <div v-else class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <RouterLink v-for="design in designs.items" :key="design.designId"
          class="group min-w-0 rounded-xl border bg-card p-4 transition-colors hover:border-primary/60"
          :to="{ path: editorPath(design.designId), query: { view: 'layout', from } }">
          <div class="mb-4 flex h-32 justify-center rounded-lg bg-muted/50 p-4 text-primary" aria-hidden="true">
            <svg v-if="design.preview" class="size-full" :viewBox="`0 0 ${design.preview.width} ${design.preview.depth}`">
              <rect width="100%" height="100%" fill="currentColor" fill-opacity=".06" stroke="currentColor" stroke-opacity=".4" vector-effect="non-scaling-stroke" />
              <g :transform="`translate(0 ${design.preview.depth}) scale(1 -1)`" fill="currentColor">
                <rect v-for="(block, index) in design.preview.blocks" :key="index" :x="block.x" :y="block.y"
                  :width="block.width" :height="block.depth" :opacity="block.kind === 'fixture' ? .45 : .9" />
              </g>
            </svg>
            <Box v-else class="size-10 self-center opacity-50" />
          </div>
          <h3 class="truncate font-semibold group-hover:text-primary">{{ design.name }}</h3>
          <p v-if="design.preview" class="mt-1 text-sm text-muted-foreground">{{ design.preview.width / 1000 }} × {{ design.preview.depth / 1000 }} m</p>
          <div class="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <time class="text-muted-foreground" :datetime="design.updatedAt">{{ new Date(design.updatedAt).toLocaleString() }}</time>
            <span class="inline-flex items-center gap-1 text-primary">{{ t('aiWorkbench.edit') }}<ArrowRight class="size-3" /></span>
          </div>
        </RouterLink>
      </div>
      <div v-if="!recent && designs.total > pageSize" class="mt-3 flex justify-end gap-2">
        <Button variant="outline" :disabled="page === 1" @click="page--">{{ t('aiWorkbench.prev') }}</Button>
        <Button variant="outline" :disabled="page * pageSize >= designs.total" @click="page++">{{ t('aiWorkbench.next') }}</Button>
      </div>
    </template>
    <p v-else>{{ t('aiWorkbench.loading') }}</p>
  </div>
</template>
