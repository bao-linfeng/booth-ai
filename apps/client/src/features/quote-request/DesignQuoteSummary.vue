<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import DesignThumbnail from '@/features/design/DesignThumbnail.vue'
import { bomPreview } from '@/features/design/product-system'
import type { DesignQuoteSnapshot } from '@/services/api/design-quote-requests'

const props = defineProps<{
  snapshot: DesignQuoteSnapshot['designSnapshot']
  items: DesignQuoteSnapshot['designBomItems']
}>()
const { t } = useI18n()
const preview = computed(() => props.snapshot.layout && bomPreview(props.snapshot.layout))
function omissionLabel(text: string) {
  const [kind, reason] = text.split(':')
  return t('designQuote.' + kind) + ' · ' + t(reason === 'stale' ? 'designQuote.stale' : 'projects.materialMissing')
}
</script>

<template>
  <section class="studio-panel min-w-0 space-y-4 p-4 md:p-6">
    <h2 class="studio-section-title break-words">{{ snapshot.title }} · v{{ snapshot.revision }}</h2>
    <div v-if="preview" class="rounded-lg bg-muted/40 p-4 text-center text-sm">
      <DesignThumbnail class="mx-auto mb-2 h-44 w-full text-primary" :preview="preview" />
      {{ preview.width / 1000 }} × {{ preview.depth / 1000 }} m
    </div>
    <div v-if="snapshot.files.length" class="flex flex-wrap gap-3">
      <a v-for="file in snapshot.files" :key="file.name" :href="file.url" :download="file.name" target="_blank" rel="noopener noreferrer"
        class="break-all text-sm text-primary underline">
        <img v-if="['front', 'left', 'right'].includes(file.kind)" :src="file.url" :alt="file.name" class="mb-1 h-24 rounded object-contain" />
        {{ t('designQuote.' + file.kind) }} · {{ file.name }}
      </a>
    </div>
    <ul v-if="snapshot.omissions.length" class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <li v-for="(item, index) in snapshot.omissions" :key="index">{{ omissionLabel(item) }}</li>
    </ul>
    <h3 class="studio-card-title">{{ t('projects.materialBom') }} <span v-if="snapshot.bomRevision">v{{ snapshot.bomRevision }}</span> ({{ items.length }})</h3>
    <ul class="max-h-96 divide-y overflow-y-auto text-sm">
      <li v-for="row in items" :key="row.id" class="flex flex-wrap items-center justify-between gap-2 py-2">
        <div class="min-w-0 break-words">
          <p>{{ row.productName }} <span v-if="!row.erpCode || !row.measurementKind" class="text-xs text-warning">{{ t('designQuote.review') }}</span></p>
          <p class="text-xs text-muted-foreground">{{ row.productModel || row.sku }} {{ row.specificationMm }}</p>
        </div>
        <span class="tabular-nums">{{ row.sourceQuantity }} {{ row.sourceUnit }}<template v-if="row.measurementKind && row.pricingUnit !== row.sourceUnit"> → {{ row.quantity }} {{ row.pricingUnit }}</template></span>
      </li>
    </ul>
  </section>
</template>
