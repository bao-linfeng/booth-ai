<script setup lang="ts">
import { provide, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, RouterView } from 'vue-router'
import ChatLauncher from '@/features/customer-service/ChatLauncher.vue'
import { customerServiceKey, useCustomerService } from '@/features/customer-service/useCustomerService'
import { pageKey } from '@/router/page-key'

// 让懒加载页面和常驻聊天面板始终使用同一个会话实例。
provide(customerServiceKey, useCustomerService())
const route = useRoute()
const { t } = useI18n()

watchEffect(() => {
  const titleKey = route.meta.titleKey
  document.title = typeof titleKey === 'string' ? `${t(titleKey)} · LingTong AI` : t('nav.brand')
})
</script>

<template>
  <RouterView v-slot="{ Component, route: viewRoute }">
    <component :is="Component" :key="pageKey(viewRoute)" />
  </RouterView>
  <!-- 在线客服悬浮按钮与面板全局常驻（含首页与回复邮件的 ?cs=open 落地页），登录页不显示 -->
  <ChatLauncher v-if="route.name !== 'Login'" />
</template>
