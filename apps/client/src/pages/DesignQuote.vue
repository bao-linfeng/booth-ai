<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import MainLayout from '@/layouts/MainLayout.vue'
import { useAuthStore } from '@/stores/auth'
import { Button } from '@/components/ui/button'
import { designQuoteEnabled } from '@/features/quote-request/designQuote'
import DesignQuoteForm from '@/features/quote-request/DesignQuoteForm.vue'
import DesignQuotePaused from '@/features/quote-request/DesignQuotePaused.vue'

const { t } = useI18n()
const auth = useAuthStore()
</script>

<template>
  <MainLayout>
    <main id="main-content" class="studio-page">
      <header v-if="!designQuoteEnabled || !auth.isLoggedIn || !auth.currentUser?.id" class="studio-header">
        <h1 class="studio-title">{{ t('projects.sourceDesignQuote') }}</h1>
      </header>
      <DesignQuoteForm v-if="designQuoteEnabled && auth.isLoggedIn && auth.currentUser?.id" :key="auth.currentUser.id" />
      <Button v-else-if="designQuoteEnabled" as-child>
        <RouterLink :to="{ path: '/login', query: { redirect: $route.fullPath } }">{{ t('projects.loginAndReturn') }}</RouterLink>
      </Button>
      <DesignQuotePaused v-else />
    </main>
  </MainLayout>
</template>
