<script setup lang="ts">
import { draftEditingError } from '@/services/api/design/drafts'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Box } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import DesignThumbnail from './DesignThumbnail.vue'
import type DraftActions from './DraftActions.vue'
import type { useLayoutDraft } from './useLayoutDraft'
import { generatedLayout } from './generated-layout'

const props = defineProps<{
  state: ReturnType<typeof useLayoutDraft>
  actions?: InstanceType<typeof DraftActions>
  canRetry?: boolean
}>()
const emit = defineEmits<{ resume: []; saved: [] }>()
const { t } = useI18n()
const { current, loading, submitting, cancelling, loadFailed, running, planStage } = props.state
const busy = computed(() => loading.value || submitting.value || cancelling.value)
const editingError = computed(() => current.value && draftEditingError(current.value))
const retryError = ref('')
watch(current, () => { retryError.value = '' })
const retryable = computed(() => {
  const status = current.value?.layoutJob?.status
  return (status === 'failed' || status === 'cancelled') && !!current.value?.generationInput
})
const dimensions = computed(() => current.value?.draft?.config ?? current.value?.generationInput)
const preview = computed(() => {
  const item = current.value
  if (!item || editingError.value || running.value || retryable.value) return
  const { layout, draft, generationInput, layoutJob } = item
  if (layout && draft?.entities && (!layoutJob || draft.layoutJobId === layoutJob.jobId)) {
    return { width: layout.width, depth: layout.depth, blocks: draft.entities }
  }
  const plan = layoutJob?.result ?? draft?.plan
  if (plan && generationInput) {
    const { width, depth, entities } = generatedLayout(plan, generationInput)
    return { width: width * 1000, depth: depth * 1000, blocks: entities }
  }
})

async function retry() {
  const item = current.value
  if (!item?.generationInput || !retryable.value || busy.value || !props.actions) return
  retryError.value = ''
  try {
    await props.state.submit(item.referenceAssetIds, { ...item.generationInput }, item.conceptJobId ?? undefined,
      item.designId, props.actions.replace)
  } catch {
    if (current.value === item) retryError.value = t('designStudio.planSubmitFailed')
  }
}

async function discard() {
  if (current.value && await props.actions?.discard(current.value)) await props.state.load()
}

async function save() {
  if (current.value && await props.actions?.save(current.value) === 'done') emit('saved')
}
</script>

<template>
  <div v-if="loadFailed" class="flex flex-wrap items-center gap-3">
    <p role="alert" class="text-sm text-destructive">{{ t('designStudio.planLoadFailed') }}</p>
    <Button variant="outline" :disabled="loading" @click="state.load()">{{ t('common.retry') }}</Button>
  </div>
  <section v-else-if="current" data-layout-draft class="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-4">
    <div class="flex h-24 w-32 shrink-0 items-center justify-center rounded-lg bg-muted/50 text-primary">
      <DesignThumbnail v-if="preview" :preview="preview" class="size-full p-2" :aria-label="t('aiWorkbench.draftPreview')" />
      <img v-else-if="current.referenceUrls?.[0]" :src="current.referenceUrls[0]" :alt="t('designStudio.referencePreviewAlt')" class="size-full rounded-lg object-contain" />
      <Box v-else class="size-9 opacity-50" aria-hidden="true" />
    </div>
    <div class="min-w-0 flex-1 basis-48 space-y-1 text-sm text-muted-foreground">
      <h2 class="text-xs font-semibold text-primary">{{ t('aiWorkbench.currentDraft') }}</h2>
      <strong class="block break-words text-base text-foreground">{{ current.name || t('designStudio.currentPlan') }}</strong>
      <p>{{ current.productSystemLabel }}<span v-if="dimensions"> · {{ dimensions.width }} × {{ dimensions.depth }} × {{ dimensions.height }} m</span></p>
      <p v-if="current.updatedAt">{{ t('aiWorkbench.recent') }} <time :datetime="current.updatedAt">{{ new Date(current.updatedAt).toLocaleString() }}</time></p>
      <p v-if="planStage" role="status" :class="{ 'text-destructive': current.layoutJob?.status === 'failed' }">{{ planStage }}</p>
      <p v-if="editingError" role="alert" class="text-destructive">{{ editingError }}</p>
      <p v-if="retryError" role="alert" class="text-destructive">{{ retryError }}</p>
    </div>
    <div class="flex flex-wrap gap-2">
      <Button :disabled="busy || !!editingError" @click="emit('resume')">
        {{ t(running ? 'designStudio.viewProgress' : retryable ? 'aiWorkbench.changeParameters' : 'designStudio.resumePlan') }}
      </Button>
      <Button v-if="retryable" variant="outline" :disabled="busy || !!editingError || !canRetry" @click="retry">{{ t('designStudio.retryPlan') }}</Button>
      <Button v-else-if="!running" variant="outline" :disabled="busy || !!editingError || !(current.layout || current.draft?.plan || current.layoutJob?.result)" @click="save">{{ t('aiWorkbench.saveDesign') }}</Button>
      <Button variant="ghost" :disabled="busy" @click="discard">{{ t('aiWorkbench.discardDraft') }}</Button>
    </div>
  </section>
</template>
