<script setup lang="ts">
import type { Design, Filters, Layout } from '#/api/core/design/records';

import { ref, shallowRef } from 'vue';

import { Page, useVbenModal } from '@vben/common-ui';

import { Alert, Button, Spin, Tooltip } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { getDesign } from '#/api/core/design/records';

import DesignDetailAction from '../DesignDetailAction.vue';
import DesignStatusTag from './DesignStatusTag.vue';
import LayoutPreview from './LayoutPreview.vue';
import { designGridOptions, formOptions, statusColumn } from './options';

const [Grid] = useVbenVxeGrid<Design, Filters>({
  tableTitle: '平面布局',
  formOptions,
  gridOptions: {
    ...designGridOptions(),
    columns: [
      { field: 'name', title: '设计名称', minWidth: 180 },
      statusColumn,
      { field: 'username', title: '用户名', minWidth: 120 },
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
        width: 120,
        slots: { default: 'action' },
      },
    ],
  },
});

const layout = shallowRef<Layout | null>(null);
const loading = ref(false);
const failed = ref(false);
let request = 0;
const [Modal, modalApi] = useVbenModal({
  class: 'w-[min(1000px,95vw)]',
  footer: false,
  onOpenChange(open) {
    if (!open) request++;
  },
});

async function preview(row: Design) {
  const current = ++request;
  loading.value = true;
  failed.value = false;
  layout.value = null;
  modalApi.setState({ title: `平面布局 · ${row.name}` });
  modalApi.open();
  try {
    const design = await getDesign(row.designId);
    if (request === current) layout.value = design.layout;
  } catch {
    if (request === current) failed.value = true;
  } finally {
    if (request === current) loading.value = false;
  }
}
</script>

<template>
  <Page auto-content-height>
    <Grid>
      <template #status="{ row }">
        <DesignStatusTag :status="row.status" />
      </template>
      <template #action="{ row }">
        <Tooltip title="预览布局">
          <Button
            aria-label="预览布局"
            v-access:code="['design-records.detail']"
            type="link"
            size="small"
            @click="preview(row)"
          >
            <span class="icon-[lucide--eye]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
        <DesignDetailAction :design-id="row.designId" />
      </template>
    </Grid>
    <Modal>
      <Spin v-if="loading" tip="正在加载布局" />
      <Alert v-else-if="failed" message="布局加载失败" type="error" />
      <LayoutPreview v-else :layout="layout" />
    </Modal>
  </Page>
</template>
