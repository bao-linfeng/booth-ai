<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Headset } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { appLocale } from '@/plugins/i18n'
import { useCustomerService } from './useCustomerService'

defineProps<{ floating?: boolean }>()
const { t } = useI18n()
const { state, openWith } = useCustomerService()
const unread = computed(() => (state.open ? 0 : state.unreadCount))
</script>

<template>
  <Button
    type="button"
    size="icon"
    :variant="floating ? 'default' : 'ghost'"
    :class="floating
      ? ['fixed bottom-6 z-40 hidden size-14 rounded-full shadow-lg transition-transform hover:scale-105 lg:flex', appLocale === 'ar' ? 'left-6' : 'right-6']
      : 'relative lg:hidden'"
    :aria-label="unread ? `${t('customerService.launcher')} · ${t('customerService.unread', { count: unread })}` : t('customerService.launcher')"
    data-cs-launcher
    @click="openWith(undefined, 'floating')"
  >
    <Headset :class="floating ? '!size-6' : '!size-5'" aria-hidden="true" />
    <span v-if="unread" class="absolute -top-1 -end-1 min-w-5 rounded-full bg-destructive px-1.5 text-xs leading-5 text-destructive-foreground" data-cs-unread>
      {{ unread > 99 ? '99+' : unread }}
    </span>
  </Button>
</template>
