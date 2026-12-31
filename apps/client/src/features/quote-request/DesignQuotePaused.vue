<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'

const { t } = useI18n()
</script>

<template>
  <section class="studio-panel space-y-4 p-4 md:p-6">
    <p role="status">{{ t('designQuote.paused') }}</p>
    <div class="flex flex-wrap gap-2">
      <Button as-child><RouterLink to="/projects">{{ t('titles.myProjects') }}</RouterLink></Button>
      <Button variant="outline" as-child><RouterLink to="/history/designs">{{ t('aiWorkbench.myDesigns') }}</RouterLink></Button>
      <slot />
    </div>
  </section>
</template>
