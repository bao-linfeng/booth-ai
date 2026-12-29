<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { SelectionQuoteHandoff } from './handoff'

defineProps<{ summary: SelectionQuoteHandoff['matchingSummary'] }>()
const { t } = useI18n()
</script>

<template>
  <div class="space-y-2 border-t pt-4 text-sm">
    <p class="font-medium">{{ summary.matchType === 'direct' ? t('quoteRequest.requirementMatched') : t('quoteRequest.requirementReference') }}</p>
    <p v-for="difference in summary.differences" :key="difference.field">{{ difference.requested }} → {{ difference.actual }}：{{ difference.reason }}</p>
    <p v-for="miss in summary.preferenceMisses" :key="miss">{{ t('schemeCard.preferenceHint') }}{{ miss }}</p>
    <p v-for="confirmation in summary.pendingConfirmations" :key="confirmation.message">{{ t('quoteRequest.pendingConfirm') }}{{ confirmation.message }}</p>
  </div>
</template>
