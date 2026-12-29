<script setup lang="ts">
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCredits } from '@/composables/useCredits'
import { Button } from '@/components/ui/button'

defineProps<{ unit: number; total: number; background?: boolean }>()
const { t } = useI18n()
const { available, loading, fetchBalance } = useCredits()
onMounted(fetchBalance)
</script>

<template>
  <div class="grid gap-1 rounded-md bg-muted p-3 text-sm" role="status">
    <p>{{ t(background ? 'designStudio.canvasCreditPrice' : 'designStudio.creditPrice', { unit, total }) }}</p>
    <p class="font-medium">
      {{ t('schemeTheme.balanceLabel') }}
      <span v-if="available != null">{{ available }}</span>
      <span v-else-if="loading">…</span>
      <Button v-else type="button" variant="link" size="sm" @click="fetchBalance">{{ t('schemeTheme.retryBalance') }}</Button>
    </p>
  </div>
</template>
