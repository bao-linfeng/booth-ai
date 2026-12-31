<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { useI18n } from 'vue-i18n'

defineProps<{ active: 'designs' | 'searches' | 'concept' | 'art', actionTo: string, actionLabel: string }>()
const { t } = useI18n()
const categories = [
  { id: 'designs', label: 'aiWorkbench.myDesigns', to: '/history/designs' },
  { id: 'searches', label: 'nav.mySearches', to: '/history/matches' },
  { id: 'concept', label: 'aiWorkbench.concepts', to: '/history/concepts' },
  { id: 'art', label: 'aiWorkbench.backgrounds', to: '/history/backgrounds' },
]
</script>

<template>
  <header class="flex flex-wrap items-center justify-between gap-4">
    <h1 class="studio-title">{{ t('titles.workbenchHistory') }}</h1>
    <p v-if="active === 'searches'" class="sr-only">{{ t('searches.pageNote') }}</p>
    <Button as-child>
      <RouterLink :to="actionTo">{{ actionLabel }}</RouterLink>
    </Button>
  </header>
  <nav class="flex flex-wrap gap-2 border-b pb-3" :aria-label="t('titles.workbenchHistory')">
    <RouterLink v-for="category in categories" :key="category.id" :to="category.to"
      :aria-current="active === category.id ? 'page' : undefined"
      class="inline-flex min-h-11 items-center rounded-md px-3 py-2 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring md:min-h-9"
      :class="active === category.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'">
      {{ t(category.label) }}
    </RouterLink>
  </nav>
</template>
