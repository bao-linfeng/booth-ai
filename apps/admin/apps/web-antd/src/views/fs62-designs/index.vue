<script setup lang="ts">
import type { Design, Filters } from '#/api/core/fs62-designs';

import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';

import { Page } from '@vben/common-ui';

import { Alert } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { listDesigns } from '#/api/core/fs62-designs';

const route = useRoute();
const source = computed(() => {
  const { conceptJobId, artworkJobId } = route.query;
  return {
    conceptJobId: typeof conceptJobId === 'string' ? conceptJobId : undefined,
    artworkJobId: typeof artworkJobId === 'string' ? artworkJobId : undefined,
  };
});
const [Grid, gridApi] = useVbenVxeGrid<Design, Filters>({
  tableTitle: 'AI 工作台方案',
  formOptions: {
    schema: [
      {
        component: 'Input',
        fieldName: 'keyword',
        label: '方案关键词',
        componentProps: { allowClear: true, placeholder: '请输入方案关键词' },
      },
      {
        component: 'Input',
        fieldName: 'username',
        label: '用户名',
        componentProps: { allowClear: true },
      },
      {
        component: 'Input',
        fieldName: 'designId',
        label: '方案 ID',
        componentProps: { allowClear: true },
      },
    ],
  },
  gridOptions: {
    columns: [
      { field: 'name', title: '方案名称', minWidth: 180 },
      { field: 'username', title: '用户名', minWidth: 120 },
      {
        field: 'conceptJobId',
        title: '概念图',
        width: 90,
        formatter: ({ row }: { row: Design }) =>
          row.conceptJobId ? '已关联' : '—',
      },
      {
        field: 'artworkJobId',
        title: '画面稿',
        width: 90,
        formatter: ({ row }: { row: Design }) =>
          row.artworkJobId ? '已关联' : '—',
      },
      { field: 'modelCount', title: '模型任务', width: 100 },
      { field: 'versionCount', title: '清单版本数', width: 110 },
      { field: 'designId', title: '方案 ID', minWidth: 200 },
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
    height: 'auto',
    rowConfig: { keyField: 'designId' },
    pagerConfig: { enabled: true, pageSize: 20 },
    toolbarConfig: { custom: true, refresh: true, zoom: true },
    showOverflow: 'tooltip',
    proxyConfig: {
      ajax: {
        query: (
          { page }: { page: { currentPage: number; pageSize: number } },
          filters: Filters = {},
        ) =>
          listDesigns({
            ...source.value,
            keyword: filters.keyword?.trim() || undefined,
            username: filters.username?.trim() || undefined,
            designId: filters.designId?.trim() || undefined,
            page: page.currentPage,
            pageSize: page.pageSize,
          }),
      },
    },
  },
});
watch(source, () => {
  if (route.name === 'Fs62Designs') void gridApi.reload();
});
</script>
<template>
  <Page auto-content-height>
    <Alert
      v-if="source.conceptJobId || source.artworkJobId"
      type="info"
      class="mb-3"
      show-icon
    >
      <template #message>
        {{ source.conceptJobId ? '概念任务' : '画稿任务' }}
        {{ source.conceptJobId || source.artworkJobId }}
        <RouterLink :to="{ name: 'Fs62Designs' }">清除关联筛选</RouterLink>
      </template>
    </Alert>
    <Grid>
      <template #action="{ row }">
        <RouterLink
          v-access:code="['generation.detail']"
          :to="`/ai-workbench/designs/${encodeURIComponent(row.designId)}`"
        >
          查看详情
        </RouterLink>
      </template>
    </Grid>
  </Page>
</template>
