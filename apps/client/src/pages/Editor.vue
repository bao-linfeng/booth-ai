<script setup lang="ts">
import { computed, defineAsyncComponent, onScopeDispose } from 'vue'
import { Button } from '@/components/ui/button'
import { editorPath } from '@/router/editor'
import { useReturnLink } from '@/router/return-link'
import { provideDesign } from '@/features/design/design'
import { useAuthStore } from '@/stores/auth'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'

const route = useRoute()
const auth = useAuthStore()
const owner = auth.currentUser?.id
const { session, load, ready, error, cache, sync, synced, isDraft, blocked, existingId, switched } = provideDesign()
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
  if (!isDraft.value) return cache()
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
const back = useReturnLink('/')
const id = route.params.designId
const designId = typeof id === 'string' && id !== 'new' ? id : undefined
const { fresh, blank, legacy, resume, generated, ...query } = route.query
const create = !designId && (fresh === '1' || (!resume && !legacy && !query.backgroundJobId))
async function openEditor() {
  await load(designId, create, typeof legacy === 'string' ? legacy : undefined)
  if (authorized.value && ready.value && (designId !== session.id || fresh || blank || legacy || resume || generated)) {
    void router.replace({ path: editorPath(session.id), query, hash: route.hash })
  }
}
void openEditor()
const LayoutView = defineAsyncComponent(() => import('@/pages/EditorLayout.vue'))
const WorkbenchView = defineAsyncComponent(() => import('@/pages/EditorWorkbench.vue'))
const activeView = computed(() => route.query.view === 'layout' || route.query.layoutView === 'bom' ? LayoutView : WorkbenchView)
</script>

<template>
  <RouterLink v-if="!authorized" to="/design">账号已切换，返回展台设计</RouterLink>
  <template v-else>
    <p v-if="error" role="alert" class="flex flex-wrap items-center justify-center gap-3 p-3 text-destructive">{{ error }}
      <RouterLink v-if="existingId" :to="{ path: editorPath(existingId), query: { view: 'layout' } }">继续编辑</RouterLink>
      <Button v-else-if="!ready" variant="link" @click="openEditor">重新加载</Button>
      <Button v-else-if="blocked" variant="link" @click="reloadDraft">重新加载</Button>
      <Button v-else-if="isDraft" variant="link" @click="sync().catch(() => {})">重试</Button>
      <RouterLink v-if="isDraft || !ready" to="/design">返回展台设计</RouterLink>
      <RouterLink v-else :to="back.to">{{ back.label || '返回展台设计' }}</RouterLink>
    </p>
    <p v-else-if="!ready" role="status" class="p-3 text-center text-muted-foreground">正在加载设计…</p>
    <component v-if="ready && route.params.designId === session.id" :is="activeView" />
  </template>
</template>
