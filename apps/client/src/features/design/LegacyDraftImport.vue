<script setup lang="ts">
import { onScopeDispose, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { editorPath } from '@/router/editor'
import { createDesignDraft, getCurrentDesignDraft } from '@/services/api/design/drafts'
import { useAuthStore } from '@/stores/auth'
import DraftActions from './DraftActions.vue'
import { legacyDrafts, prepareImport, type LegacyDraft } from './legacy-drafts'

const props = defineProps<{ owner: string }>()
const auth = useAuthStore()
const router = useRouter()
const actions = ref<InstanceType<typeof DraftActions>>()
const items = ref<LegacyDraft[]>([])
const busy = ref('')
const error = ref('')
let closed = false
const active = () => !closed && props.owner === auth.currentUser?.id
function refresh() {
  try { items.value = legacyDrafts(props.owner) } catch { items.value = [] }
}
function changed(event: StorageEvent) {
  if (!event.key || event.key === 'auth') {
    closed = true
    items.value = []
    error.value = ''
  } else if (!closed && event.key.startsWith('design.import.')) refresh()
}
refresh()
window.addEventListener('storage', changed)
onScopeDispose(() => {
  closed = true
  window.removeEventListener('storage', changed)
})

async function importDraft(item: LegacyDraft) {
  if (busy.value || !active()) return
  busy.value = item.key
  error.value = ''
  try {
    const next = await navigator.locks.request(item.marker, () => prepareImport(item))
    if (!active()) return
    let result
    try {
      result = await createDesignDraft(next)
    } catch (failure) {
      const e = failure as { data?: { error?: { reason?: string } }; reason?: string }
      if (!active() || (e.data?.error?.reason ?? e.reason) !== 'DESIGN_DRAFT_EXISTS') throw failure
      const current = await getCurrentDesignDraft()
      if (!current || !active()) throw failure
      const choice = await actions.value!.replace(current, next)
      if (!choice || !active()) return
      if (choice === 'continue') {
        const running = current.layoutJob && current.layoutJob.status !== 'succeeded'
        await router.push(running ? { path: '/design', query: { resumeDraft: current.designId } }
          : { path: editorPath(current.designId), query: { view: 'layout', from: 'designs' } })
        return
      }
      result = choice
    }
    if (!result.designId || !result.draft?.config || !Array.isArray(result.draft.entities)) throw new Error('Invalid draft')
    localStorage.setItem(item.marker, 'done:' + result.designId)
    if (!active()) return
    refresh()
    await router.push({ path: editorPath(result.designId), query: { view: item.view, from: 'designs' } })
  } catch {
    if (active()) error.value = '导入未确认，本机原稿已保留。请检查网络和浏览器存储后重试。'
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <section v-if="items.length || error" class="space-y-2 rounded-lg border p-4 text-sm">
    <h2 class="font-semibold">导入本机旧草稿</h2>
    <p class="text-muted-foreground">每次选择一份导入当前账号。导入后保留本机原稿。</p>
    <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
    <div v-for="(item, index) in items" :key="item.key" class="flex items-center justify-between gap-3">
      <div class="min-w-0 break-all">
        {{ index + 1 }}. {{ item.name }}
        <p class="text-xs text-muted-foreground">{{ item.dimensions }} · {{ item.view === 'art' ? '画面' : '布局' }}{{ item.guest ? ' · 未关联账号' : '' }}</p>
      </div>
      <Button variant="outline" size="sm" :disabled="!!busy" @click="importDraft(item)">
        {{ busy === item.key ? '导入中…' : '导入' }}
      </Button>
    </div>
    <DraftActions ref="actions" />
  </section>
</template>
