<script setup lang="ts">
import { useI18n } from 'vue-i18n'

defineProps<{ active: 'designs' | 'searches' | 'concept' | 'art' | 'projects' }>()
const { t } = useI18n()
const categories = [
  { id: 'designs', label: 'aiWorkbench.myDesigns', to: '/ai-workbench/history' },
  { id: 'searches', label: 'nav.mySearches', to: '/my-searches' },
  { id: 'concept', label: 'aiWorkbench.concepts', to: '/ai-workbench/history?tab=concept' },
  { id: 'art', label: 'aiWorkbench.backgrounds', to: '/ai-workbench/history?tab=art' },
  { id: 'projects', label: 'nav.myProjects', to: '/my-projects' },
]
</script>

<template>
  <nav class="flex flex-wrap gap-2 border-b pb-3" :aria-label="t('titles.workbenchHistory')">
    <RouterLink v-for="category in categories" :key="category.id" :to="category.to"
      :aria-current="active === category.id ? 'page' : undefined"
      class="rounded-md px-3 py-2 text-sm font-medium"
      :class="active === category.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'">
      {{ t(category.label) }}
    </RouterLink>
  </nav>
</template>
