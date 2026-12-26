<script setup lang="ts">
import type { Design, Filters } from '#/api/core/design/records';

import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';

import { Page } from '@vben/common-ui';

import { Alert } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';

import DesignDetailAction from '../DesignDetailAction.vue';
import DesignStatusTag from './DesignStatusTag.vue';
import { designGridOptions, formOptions, statusColumn } from './options';

const route = useRoute();
const source = computed(() => {
  const { conceptJobId, backgroundJobId = route.query.artworkJobId } =
    route.query;
  return {
    conceptJobId: typeof conceptJobId === 'string' ? conceptJobId : undefined,
    backgroundJobId:
      typeof backgroundJobId === 'string' ? backgroundJobId : undefined,
  };
});
const [Grid, gridApi] = useVbenVxeGrid<Design, Filters>({
  tableTitle: '设计记录',
  formOptions,
  gridOptions: {
    ...designGridOptions(() => source.value),
    columns: [
      { field: 'name', title: '设计名称', minWidth: 180 },
      statusColumn,
      { field: 'username', title: '用户名', minWidth: 120 },
      {
        field: 'conceptJobId',
        title: '概念图',
        width: 90,
        formatter: ({ row }: { row: Design }) =>
          row.conceptJobId ? '已关联' : '—',
      },
      {
        field: 'backgroundJobId',
        title: '画面稿',
        width: 90,
        formatter: ({ row }: { row: Design }) =>
          row.backgroundJobId ? '已关联' : '—',
      },
      { field: 'productSystemLabel', title: '产品体系', width: 120 },
      { field: 'modelJobCount', title: '模型任务', width: 100 },
      { field: 'bomVersionCount', title: '清单版本数', width: 110 },
      { field: 'designId', title: '设计 ID', minWidth: 200 },
      {
        field: 'createdAt',
        title: '创建时间',
        formatter: 'formatDateTime',
        width: 170,
      },
      {
        field: 'updatedAt',
        title: '更新时间',
        formatter: 'formatDateTime',
        width: 170,
      },
      {
        field: 'action',
        title: '操作',
        fixed: 'right',
        width: 100,
        slots: { default: 'action' },
      },
    ],
  },
});
watch(source, () => {
  if (route.name === 'DesignRecords') void gridApi.reload();
});
</script>
<template>
  <Page auto-content-height>
    <Alert
      v-if="source.conceptJobId || source.backgroundJobId"
      type="info"
      class="mb-3"
      show-icon
    >
      <template #message>
        {{ source.conceptJobId ? '概念图任务' : '背景图任务' }}
        {{ source.conceptJobId || source.backgroundJobId }}
        <RouterLink :to="{ name: 'DesignRecords' }">清除关联筛选</RouterLink>
      </template>
    </Alert>
    <Grid>
      <template #status="{ row }">
        <DesignStatusTag :status="row.status" />
      </template>
      <template #action="{ row }">
        <DesignDetailAction :design-id="row.designId" label="查看详情" />
      </template>
    </Grid>
  </Page>
</template>
