<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ArrowLeft } from 'lucide-vue-next'
import { useAuthStore } from '@/stores/auth'
import MainLayout from '@/layouts/MainLayout.vue'
import HistoryNav from '@/components/HistoryNav.vue'
import DesignCollection from '@/features/fs62-layout/DesignCollection.vue'
import { Button } from '@/components/ui/button'

const Studio = defineAsyncComponent(() => import('@/pages/FS62Studio.vue'))
const route = useRoute()
const auth = useAuthStore()
const { t } = useI18n()
const tab = computed(() => {
  const value = route.query.tab
  return value === 'art' || value === 'concept' ? value : 'designs'
})
</script>

<template>
  <MainLayout>
    <main id="main-content" class="studio-page">
      <header class="flex flex-wrap items-center justify-between gap-4">
        <div class="space-y-2">
          <RouterLink class="inline-flex items-center gap-2 text-sm text-primary" to="/ai-workbench">
            <ArrowLeft class="size-4" />{{ t('fs62Studio.back') }}
          </RouterLink>
          <h1 class="studio-title">{{ t('titles.workbenchHistory') }}</h1>
        </div>
        <Button as-child>
          <RouterLink :to="tab === 'art' ? '/ai-workbench/fs62?mode=art' : '/ai-workbench/fs62'">
            {{ t(tab === 'art' ? 'aiWorkbench.visualAction' : 'aiWorkbench.newDesign') }}
          </RouterLink>
        </Button>
      </header>
      <HistoryNav :active="tab" />
      <DesignCollection v-if="tab === 'designs'" />
      <Studio v-else-if="auth.currentUser" :key="tab + auth.currentUser.id" :history-tab="tab" />
      <RouterLink v-else :to="{ path: '/auth/sign-in', query: { redirect: route.fullPath } }">{{ t('aiWorkbench.loginHistory') }}</RouterLink>
    </main>
  </MainLayout>
</template>
