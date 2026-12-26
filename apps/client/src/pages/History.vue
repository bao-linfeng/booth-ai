<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import MainLayout from '@/layouts/MainLayout.vue'
import HistoryNav from '@/components/HistoryNav.vue'
import DesignCollection from '@/features/design/DesignCollection.vue'
import { Button } from '@/components/ui/button'

import { saveNotice } from '@/features/design/save-notice'

const notice = saveNotice.value
saveNotice.value = undefined
const DesignStudio = defineAsyncComponent(() => import('@/pages/Design.vue'))
const route = useRoute()
const auth = useAuthStore()
const { t } = useI18n()
const tab = computed(() => {
  const value = route.meta.historyTab
  return value === 'art' || value === 'concept' ? value : 'designs'
})
</script>

<template>
  <MainLayout>
    <main id="main-content" class="studio-page">
      <header class="flex flex-wrap items-center justify-between gap-4">
        <div class="space-y-2">
          <h1 class="studio-title">{{ t('titles.workbenchHistory') }}</h1>
        </div>
        <Button as-child>
          <RouterLink :to="tab === 'art' ? '/background' : '/design'">
            {{ t(tab === 'art' ? 'aiWorkbench.visualAction' : 'aiWorkbench.newDesign') }}
          </RouterLink>
        </Button>
      </header>
      <HistoryNav :active="tab" />
      <p v-if="notice && notice.owner === auth.currentUser?.id" role="status" class="rounded-lg bg-muted p-3">{{ notice.message }}</p>
      <DesignCollection v-if="tab === 'designs'" from="designs" />
      <DesignStudio v-else-if="auth.currentUser" :key="tab + auth.currentUser.id" :history-tab="tab" />
      <RouterLink v-else :to="{ path: '/login', query: { redirect: route.fullPath } }">{{ t('aiWorkbench.loginHistory') }}</RouterLink>
    </main>
  </MainLayout>
</template>
