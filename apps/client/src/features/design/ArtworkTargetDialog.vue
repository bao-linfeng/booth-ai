<script setup lang="ts">
import { editorPath } from '@/router/editor'
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { listDesigns } from '@/services/api/design/records'
import { getCurrentDesignDraft } from '@/services/api/design/drafts'
import { useAuthStore } from '@/stores/auth'

defineProps<{ jobId: string; from?: string }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const auth = useAuthStore()
const currentId = ref<string>()
watch(() => auth.currentUser?.id, async (_, __, cleanup) => {
  let cancelled = false
  cleanup(() => { cancelled = true })
  currentId.value = undefined
  const item = await getCurrentDesignDraft().catch(() => null)
  if (!cancelled && item && (!item.layoutJob || item.layoutJob.status === 'succeeded')) currentId.value = item.designId
}, { immediate: true })
const page = ref(1)
const retry = ref(0)
const failed = ref(false)
const designs = ref<Awaited<ReturnType<typeof listDesigns>>>()
watch([page, retry, () => auth.currentUser?.id], async ([current], _, cleanup) => {
  let cancelled = false
  cleanup(() => { cancelled = true })
  designs.value = undefined
  failed.value = false
  try {
    const result = await listDesigns(current)
    if (!cancelled) designs.value = result
  } catch {
    if (!cancelled) failed.value = true
  }
}, { immediate: true })
</script>

<template>
  <Dialog open @update:open="open => { if (!open) emit('close') }">
    <DialogContent class="flex max-h-[85dvh] flex-col overflow-hidden [@media(max-height:480px)]:overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{{ t('aiWorkbench.applyArtwork') }}</DialogTitle>
        <DialogDescription>{{ t('designStudio.targetDescription') }}</DialogDescription>
      </DialogHeader>
      <Button as-child class="shrink-0">
        <RouterLink :to="{ path: '/editor/new', query: { fresh: '1', view: 'art', backgroundJobId: jobId, from } }">
          {{ t('designStudio.targetNew') }}
        </RouterLink>
      </Button>
      <Button v-if="currentId" as-child variant="outline" class="shrink-0">
        <RouterLink :to="{ path: editorPath(currentId), query: { view: 'art', backgroundJobId: jobId, from } }">
          {{ t('designStudio.targetCurrent') }}
        </RouterLink>
      </Button>
      <h3 class="text-sm font-medium">{{ t('designStudio.targetSaved') }}</h3>
      <Button v-if="failed" variant="outline" @click="retry++">{{ t('aiWorkbench.retry') }}</Button>
      <template v-else-if="designs">
        <p v-if="!designs.items.length">{{ t('aiWorkbench.empty') }}</p>
        <div v-else class="grid min-h-0 gap-4 overflow-y-auto overscroll-contain [@media(max-height:480px)]:min-h-24">
          <RouterLink v-for="design in designs.items" :key="design.designId"
            class="flex flex-col gap-1 rounded-lg border p-3 hover:bg-accent"
            :to="{ path: editorPath(design.designId), query: { edit: '1', view: 'art', backgroundJobId: jobId, from } }">
            <span class="break-all">{{ design.name }}</span>
            <small class="text-muted-foreground">{{ new Date(design.updatedAt).toLocaleString() }}</small>
          </RouterLink>
        </div>
        <div v-if="designs.total > 10" class="flex shrink-0 justify-between">
          <Button variant="outline" :disabled="page === 1" @click="page--">{{ t('aiWorkbench.prev') }}</Button>
          <Button variant="outline" :disabled="page * 10 >= designs.total" @click="page++">{{ t('aiWorkbench.next') }}</Button>
        </div>
      </template>
      <p v-else role="status">{{ t('aiWorkbench.loading') }}</p>
    </DialogContent>
  </Dialog>
</template>
