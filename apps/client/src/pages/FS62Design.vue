<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { useRoute } from 'vue-router'

const route = useRoute()
const LayoutView = defineAsyncComponent(() => import('@/pages/FS62Layout.vue'))
const WorkbenchView = defineAsyncComponent(() => import('@/pages/FS62Workbench.vue'))
const activeView = computed(() => route.query.view === 'layout' ? LayoutView : WorkbenchView)
</script>

<template>
  <component :is="activeView" />
</template>
