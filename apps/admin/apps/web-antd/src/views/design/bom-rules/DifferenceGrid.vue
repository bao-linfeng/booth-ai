<script setup lang="ts">
import type { SimulationDifference } from '#/api/core/design/bom-rules';

import { watch } from 'vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';

import { differenceKinds } from './comparison';

const props = defineProps<{ rows: SimulationDifference[] }>();
const [Grid, api] = useVbenVxeGrid({
  gridClass: 'p-0',
  gridOptions: {
    columns: [
      { title: '变化类型', field: 'category', width: 96 },
      { title: '项目', field: 'label', minWidth: 128 },
      { title: '生效', field: 'before', minWidth: 160 },
      { title: '草稿', field: 'after', minWidth: 160 },
    ],
    align: 'left',
    showOverflow: false,
    minHeight: 0,
    pagerConfig: { enabled: false },
    proxyConfig: { enabled: false },
  },
});
watch(
  () => props.rows,
  (rows) =>
    api.setGridOptions({
      data: rows.map((item) => ({
        ...item,
        category: differenceKinds[item.kind],
      })),
    }),
  { immediate: true },
);
</script>
<template>
  <Grid class="differences" />
</template>
<style scoped>
.differences :deep(.vxe-cell) {
  overflow-wrap: anywhere;
  white-space: pre-line;
}
</style>
