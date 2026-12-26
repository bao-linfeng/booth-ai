<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { Button } from '@/components/ui/button'
import { editorPath } from '@/router/editor'
import { useReturnLink } from '@/router/return-link'
import { provideDesign } from '@/features/design/design'
import { useAuthStore } from '@/stores/auth'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'

const route = useRoute()
const auth = useAuthStore()
const owner = auth.currentUser?.id
const { session, load, ready, error, cache } = provideDesign()
onBeforeRouteLeave(() => { if (ready.value && auth.currentUser?.id === owner) cache() })
const router = useRouter()
const back = useReturnLink('/')
const id = route.params.designId
const designId = typeof id === 'string' && id !== 'new' ? id : undefined
const { fresh, blank, legacy, resume, generated, ...query } = route.query
const create = !designId && (fresh === '1' || (!resume && !legacy && !query.backgroundJobId))
async function openEditor() {
  await load(designId, create, typeof legacy === 'string' ? legacy : undefined)
  if (ready.value && (designId !== session.id || fresh || blank || legacy || resume || generated)) {
    void router.replace({ path: editorPath(session.id), query, hash: route.hash })
  }
}
void openEditor()
const LayoutView = defineAsyncComponent(() => import('@/pages/EditorLayout.vue'))
const WorkbenchView = defineAsyncComponent(() => import('@/pages/EditorWorkbench.vue'))
const activeView = computed(() => route.query.view === 'layout' || route.query.layoutView === 'bom' ? LayoutView : WorkbenchView)
</script>

<template>
  <p v-if="error" role="alert" class="p-3 text-center text-destructive">{{ error }}
    <Button v-if="!ready" variant="link" @click="openEditor">重新加载</Button>
    <RouterLink :to="back.to">{{ back.label || '返回展台设计' }}</RouterLink>
  </p>
  <component v-if="ready && route.params.designId === session.id && auth.currentUser?.id === owner" :is="activeView" />
  <RouterLink v-else-if="auth.currentUser?.id !== owner" :to="back.to">账号已切换，{{ back.label || '返回展台设计' }}</RouterLink>
</template>
