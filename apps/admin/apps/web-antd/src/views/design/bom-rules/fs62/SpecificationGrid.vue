<script setup lang="ts">
import type { DesignBomSpecification } from './types';

import { watch } from 'vue';

import { useVbenModal } from '@vben/common-ui';

import { Button, message, Tag, Tooltip } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { useVbenVxeGrid } from '#/adapter/vxe-table';

import { useMaterialOptions } from '../material-options';

const props = defineProps<{ disabled: boolean; door: boolean }>();
const materialOptions = useMaterialOptions();
const items = defineModel<(DesignBomSpecification & { width?: number })[]>({
  required: true,
});
type Row = DesignBomSpecification & { size: string; index: number };
const [Grid, gridApi] = useVbenVxeGrid<Row>({
  tableTitle: props.door ? '成品门规格（按樘计量）' : '标准框规格库',
  tableTitleHelp: props.door
    ? '门宽 992 mm，厚度 62 mm。'
    : '按短边和长边归并规格，横竖安装共用料号。',
  gridClass: 'p-0',
  gridOptions: {
    columns: [
      { field: 'size', title: '尺寸（mm）', minWidth: 160 },
      { field: 'sku', title: '料号', minWidth: 180 },
      { field: 'name', title: '名称', minWidth: 180 },
      {
        field: 'enabled',
        title: '状态',
        width: 126,
        filters: [
          { label: '启用', value: true },
          { label: '停用', value: false },
        ],
        slots: { default: 'status' },
      },
      {
        title: '操作',
        width: 88,
        fixed: 'right',
        slots: { default: 'actions' },
      },
    ],
    pagerConfig: { enabled: false },
    proxyConfig: { enabled: false },
    toolbarConfig: { refresh: false },
    rowConfig: { keyField: 'index' },
  },
});
watch(
  items,
  (data) =>
    gridApi.setGridOptions({
      data: data.map((row, index) => ({
        ...row,
        index,
        size: `${row.width ?? 992} × ${row.height}`,
      })),
    }),
  { immediate: true, deep: true },
);

let selected = 0;
const [Editor, form] = useVbenForm({
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1',
  schema: [
    {
      component: 'Select',
      fieldName: 'sku',
      label: '料号',
      componentProps: () => materialOptions(),
      rules: 'required',
    },
    {
      component: 'Input',
      fieldName: 'name',
      label: '名称',
      componentProps: { maxlength: 200 },
      rules: 'required',
    },
    { component: 'Switch', fieldName: 'enabled', label: '启用' },
  ],
  async handleSubmit(values) {
    const sku = String(values.sku).trim();
    const name = String(values.name).trim();
    if (!sku || !name) {
      message.error('请填写有效料号和名称');
      return;
    }
    if (props.disabled) return;
    items.value = items.value.map((item, index) =>
      index === selected
        ? { ...item, sku, name, enabled: Boolean(values.enabled) }
        : item,
    );
    await modal.close();
  },
});
const [Modal, modal] = useVbenModal({
  onConfirm: () => form.validateAndSubmit(),
  confirmText: '应用到草稿',
});
async function edit(row: Row) {
  selected = row.index;
  modal
    .setState({
      title: `编辑${props.door ? '成品门' : '标准框'} · ${row.size} mm`,
      confirmDisabled: true,
    })
    .open();
  await form.reset();
  await form.setValues({ sku: row.sku, name: row.name, enabled: row.enabled });
  modal.setState({ confirmDisabled: false });
}
</script>
<template>
  <Grid>
    <template #status="{ row }">
      <Tag :color="row.enabled ? 'green' : 'default'">
        {{ row.enabled ? '启用' : '停用' }}
      </Tag>
    </template>
    <template #actions="{ row }">
      <Tooltip title="编辑">
        <Button
          type="link"
          size="small"
          aria-label="编辑"
          :disabled="disabled"
          @click="edit(row)"
        >
          <span class="icon-[lucide--pencil]"></span>
        </Button>
      </Tooltip>
    </template>
  </Grid>
  <Modal><Editor /></Modal>
</template>
