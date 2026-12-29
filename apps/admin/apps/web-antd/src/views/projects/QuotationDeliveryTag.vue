<script setup lang="ts">
import type { QuotationDelivery } from '#/api/core/projects';

import { Tag } from 'ant-design-vue';

import { deliveryLabel } from './quotation-delivery';

defineProps<{ delivery: QuotationDelivery }>();
const colors = {
  pending: 'processing',
  accepted: 'success',
  failed: 'error',
  manual: 'success',
  unknown: 'warning',
};
</script>

<template>
  <Tag :color="colors[delivery.status]">
    r{{ delivery.revision }} ·
    {{ deliveryLabel(delivery.status, delivery.errorCode) }}
  </Tag>
</template>
