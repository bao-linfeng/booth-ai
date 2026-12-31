<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onScopeDispose, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { editorPath } from '@/router/editor'
import DraftActions from '@/features/design/DraftActions.vue'
import { provideDesign } from '@/features/design/design'
import { useAuthStore } from '@/stores/auth'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'

const route = useRoute()
const auth = useAuthStore()
const owner = auth.currentUser?.id
const { session, load, ready, error, released, sync, synced, isDraft, blocked, existingId, switched } = provideDesign()
const authorized = computed(() => !switched.value && auth.currentUser?.id === owner)
function beforeUnload(event: BeforeUnloadEvent) {
  if (!authorized.value || !isDraft.value || synced.value) return
  event.preventDefault()
  event.returnValue = true
}
window.addEventListener('beforeunload', beforeUnload)
onScopeDispose(() => {
  window.removeEventListener('beforeunload', beforeUnload)
})
async function commitBeforeNavigation(leaving: boolean) {
  if (!ready.value || !authorized.value) return
  if (released.value) return
  try {
    await sync()
  } catch {
    return leaving && window.confirm('修改尚未保存，离开将丢失本页修改。确定离开吗？')
  }
}
onBeforeRouteLeave(() => commitBeforeNavigation(true))
onBeforeRouteUpdate((to, from) => {
  const leaving = to.params.designId !== from.params.designId
  if (leaving || to.query.view !== from.query.view || to.query.layoutView !== from.query.layoutView) {
    return commitBeforeNavigation(leaving)
  }
})
function reloadDraft() {
  if (!window.confirm('重新加载将丢弃本页未提交的修改，确定继续吗？')) return
  window.removeEventListener('beforeunload', beforeUnload)
  window.location.reload()
}
const router = useRouter()
const actions = ref<InstanceType<typeof DraftActions>>()
const id = route.params.designId
const designId = typeof id === 'string' && id !== 'new' ? id : undefined
const { fresh, blank, legacy, resume, generated, edit, ...query } = route.query
const create = !designId && (fresh === '1' || (!resume && !query.backgroundJobId))
async function openEditor() {
  if (legacy) {
    await router.replace('/history/designs')
    return
  }
  await load(designId, create, async (current, next) => {
    const choice = await actions.value!.replace(current, next)
    if (choice === 'continue') {
      // 继续原草稿不应应用本次新建所选的背景图或触发生成。
      const running = current.layoutJob && current.layoutJob.status !== 'succeeded'
      await router.replace(running ? '/design' : {
        path: editorPath(current.designId), query: { view: 'layout', from: query.from },
      })
      return null
    }
    return choice
  })
  if (authorized.value && ready.value && (designId !== session.id || fresh || blank || resume || generated)) {
    void router.replace({ path: editorPath(session.id), query, hash: route.hash })
  }
}
onMounted(openEditor)
const LayoutView = defineAsyncComponent(() => import('@/pages/EditorLayout.vue'))
const WorkbenchView = defineAsyncComponent(() => import('@/pages/EditorWorkbench.vue'))
const activeView = computed(() => route.query.view === 'layout' || route.query.layoutView === 'bom' ? LayoutView : WorkbenchView)
</script>

<template>
  <RouterLink v-if="!authorized" class="studio-container block text-center text-sm underline underline-offset-4" to="/design">账号已切换，返回展台设计</RouterLink>
  <template v-else>
    <DraftActions ref="actions" />
    <p v-if="error" role="alert" class="mx-auto my-4 flex w-[calc(100%-2rem)] max-w-[1320px] flex-wrap items-center justify-center gap-3 rounded-lg border border-destructive/40 bg-card p-4 text-sm text-destructive [&_a]:underline">{{ error }}
      <RouterLink v-if="existingId" :to="{ path: editorPath(existingId), query: { view: 'layout' } }">继续编辑</RouterLink>
      <Button v-else-if="!ready" variant="link" @click="openEditor">重新加载</Button>
      <Button v-else-if="blocked" variant="link" @click="reloadDraft">重新加载</Button>
      <Button v-else-if="isDraft" variant="link" @click="sync().catch(() => {})">重试</Button>
      <RouterLink to="/design">返回展台设计</RouterLink>
    </p>
    <p v-else-if="!ready" role="status" class="studio-container text-center text-sm text-muted-foreground">正在加载设计…</p>
    <component v-if="ready && route.params.designId === session.id" :is="activeView" />
  </template>
</template>
