<script setup lang="ts">
import type { DesignStatus } from '#/api/core/design/records';

import { Tag } from 'ant-design-vue';

import { statusLabels } from './options';

defineProps<{ status: DesignStatus }>();

const colors: Record<DesignStatus, string> = {
  draft: 'blue',
  saved: 'green',
  archived: 'orange',
  discarded: 'default',
};
</script>

<template>
  <Tag :color="colors[status]">{{ statusLabels[status] || '—' }}</Tag>
</template>
