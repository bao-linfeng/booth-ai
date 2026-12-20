<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ChevronRight } from 'lucide-vue-next'
import { breadcrumbs, type BreadcrumbContext } from '@/router/breadcrumbs'

const props = defineProps<{ context?: BreadcrumbContext }>()
const route = useRoute()
const { t } = useI18n()
const widthClass = computed(() => {
  if (route.name === 'Editor') {
    return route.query.view === 'layout' || route.query.layoutView === 'bom'
      ? 'w-[calc(100%-2rem)] max-w-[1320px] max-[520px]:w-[calc(100%-1rem)]'
      : 'w-[calc(100%-2rem)] max-w-[1280px]'
  }
  if (route.name === 'Design' || route.name === 'Background') return 'w-[calc(100%-2rem)] max-w-[1120px]'
  return 'w-full max-w-[1280px] px-4 md:px-8 lg:px-10'
})
const items = computed(() => breadcrumbs(route, props.context))
</script>

<template>
  <nav v-if="items.length" :aria-label="t('nav.breadcrumb')" class="mx-auto pt-5"
    :class="widthClass">
    <ol class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
      <li v-for="(item, index) in items" :key="item.titleKey" class="flex items-center gap-2">
        <ChevronRight v-if="index" class="size-3.5 shrink-0" aria-hidden="true" />
        <RouterLink v-if="item.to" :to="item.to" class="rounded-sm hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {{ t(item.titleKey) }}
        </RouterLink>
        <span v-else aria-current="page" class="font-medium text-foreground">{{ t(item.titleKey) }}</span>
      </li>
    </ol>
  </nav>
</template>
