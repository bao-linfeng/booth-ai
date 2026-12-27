<script setup lang="ts">
import { Loader2, PencilRuler } from 'lucide-vue-next'
import { onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { editorPath } from '@/router/editor'
import { getCurrentDesignDraft, startDraft } from '@/services/api/design/drafts'
import { useAuthStore } from '@/stores/auth'
import DraftActions from './DraftActions.vue'

const props = defineProps<{ code: string; image?: string }>()
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const actions = ref<InstanceType<typeof DraftActions>>()
const busy = ref(false)
const error = ref('')
let requestId = ''
let generation = 0
function reset() {
  generation++
  requestId = ''
  busy.value = false
  error.value = ''
}
function identityChanged(event: StorageEvent) {
  if (!event.key || event.key === 'auth') reset()
}
watch(() => auth.currentUser?.id, reset)
window.addEventListener('storage', identityChanged)
onScopeDispose(() => {
  reset()
  window.removeEventListener('storage', identityChanged)
})

function reason(failure: unknown) {
  const e = failure as { data?: { error?: { reason?: string } }; reason?: string }
  return e?.data?.error?.reason ?? e?.reason
}

async function derive() {
  if (busy.value) return
  if (!auth.currentUser) {
    await router.push({ path: '/login', query: { redirect: route.fullPath } })
    return
  }
  const operation = generation
  busy.value = true
  error.value = ''
  try {
    requestId ||= crypto.randomUUID()
    const next = { sourceType: 'scheme' as const, schemeCode: props.code, requestId }
    let result
    try {
      result = await startDraft(next)
    } catch (failure) {
      if (operation !== generation || reason(failure) !== 'DESIGN_DRAFT_EXISTS') throw failure
      const current = await getCurrentDesignDraft()
      if (operation !== generation || !current) throw failure
      const choice = await actions.value!.replace(current, next)
      if (!choice || operation !== generation) return
      if (choice === 'continue') {
        const running = current.layoutJob && current.layoutJob.status !== 'succeeded'
        await router.push(running ? { path: '/design', query: { resumeDraft: current.designId } }
          : { path: editorPath(current.designId), query: { view: 'layout' } })
        return
      }
      result = choice
    }
    if (operation !== generation) return
    if (!result.designId || !result.revision) throw new Error('Invalid draft')
    await router.push({
      path: editorPath(result.designId),
      query: { view: 'layout', schemeCode: props.code, matchId: route.query.matchId, image: props.image },
    })
  } catch (failure) {
    if (operation === generation) error.value = reason(failure) === 'DESIGN_TEMPLATE_UNAVAILABLE'
      ? t('schemeDetail.templateUnavailable') : t('schemeDetail.deriveFailed')
  } finally {
    if (operation === generation) busy.value = false
  }
}
</script>

<template>
  <div class="mt-5 space-y-3 border-t pt-5">
    <p class="text-sm leading-relaxed text-muted-foreground">{{ t('schemeDetail.deriveHint') }}</p>
    <Button variant="outline" class="h-auto min-h-10 w-full whitespace-normal" :disabled="busy" :aria-busy="busy" @click="derive">
      <Loader2 v-if="busy" class="mr-2 size-4 animate-spin" aria-hidden="true" />
      <PencilRuler v-else class="mr-2 size-4" aria-hidden="true" />
      {{ t(busy ? 'schemeDetail.deriving' : 'schemeDetail.derive') }}
    </Button>
    <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
    <DraftActions ref="actions" />
  </div>
</template>
