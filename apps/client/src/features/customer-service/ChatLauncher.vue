<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ChatButton from './ChatButton.vue'
import ChatPanel from './ChatPanel.vue'
import { useCustomerService } from './useCustomerService'

// 窄屏入口由导航栏展示，聊天面板和会话监听始终常驻。
const route = useRoute()
const router = useRouter()
const { openWith, startIdlePolling, stopIdlePolling } = useCustomerService()

watch(() => route.query.cs, value => {
  if (value !== 'open') return
  const { cs: _cs, ...query } = route.query
  void router.replace({ query })
  void openWith(undefined, 'floating')
}, { immediate: true })

onMounted(startIdlePolling)
onBeforeUnmount(stopIdlePolling)
</script>

<template>
  <ChatButton floating />
  <ChatPanel />
</template>
