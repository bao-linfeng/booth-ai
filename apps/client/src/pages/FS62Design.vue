<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { provideDesign } from '@/features/fs62-layout/design'
import { useAuthStore } from '@/stores/auth'
import { useRoute, useRouter } from 'vue-router'

const route = useRoute()
const auth = useAuthStore()
const owner = auth.currentUser?.id
const { session, load, ready, error } = provideDesign()
const router = useRouter()
const { designId, fresh, blank, legacy, ...query } = route.query
void load(typeof designId === 'string' ? designId : undefined, fresh === '1', typeof legacy === 'string' ? legacy : undefined).then(() => {
  if (ready.value && (designId !== session.id || fresh || blank || legacy)) {
    void router.replace({ query: { ...query, designId: session.id } })
  }
})
const LayoutView = defineAsyncComponent(() => import('@/pages/FS62Layout.vue'))
const WorkbenchView = defineAsyncComponent(() => import('@/pages/FS62Workbench.vue'))
const activeView = computed(() => route.query.view === 'layout' ? LayoutView : WorkbenchView)
</script>

<template>
  <p v-if="error" role="alert" class="p-3 text-center text-destructive">{{ error }} <RouterLink to="/ai-workbench">返回工作台</RouterLink></p>
  <component v-if="ready && auth.currentUser?.id === owner" :is="activeView" />
  <RouterLink v-else-if="auth.currentUser?.id !== owner" to="/ai-workbench">账号已切换，请重新进入工作台</RouterLink>
</template>
