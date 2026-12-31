<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import MainLayout from '@/layouts/MainLayout.vue'
import HistoryNav from '@/components/HistoryNav.vue'
import DesignCollection from '@/features/design/DesignCollection.vue'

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
    <main id="main-content" class="studio-container space-y-4 md:space-y-5">
      <HistoryNav
        :active="tab"
        :action-to="tab === 'art' ? '/background' : '/design'"
        :action-label="t(tab === 'art' ? 'aiWorkbench.visualAction' : 'aiWorkbench.newDesign')"
      />
      <DesignCollection v-if="tab === 'designs'" from="designs" />
      <DesignStudio v-else-if="auth.currentUser" :key="tab + auth.currentUser.id" :history-tab="tab" />
      <RouterLink v-else :to="{ path: '/login', query: { redirect: route.fullPath } }">{{ t('aiWorkbench.loginHistory') }}</RouterLink>
    </main>
  </MainLayout>
</template>
