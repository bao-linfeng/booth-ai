<script setup lang="ts">
import type { DesignBomAccessory, DesignBomRuleSettings } from './types';

import { ref, watch } from 'vue';

import { useVbenModal, VbenSelect } from '@vben/common-ui';

import { Button, message, Popconfirm, Tooltip } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { useVbenVxeGrid } from '#/adapter/vxe-table';

import { useMaterialOptions } from '../material-options';

const props = defineProps<{ disabled: boolean }>();
const materialOptions = useMaterialOptions();
type Connections = DesignBomRuleSettings['connections'];
const connections = defineModel<Connections>({ required: true });
const scenes: Record<keyof Connections, string> = {
  bolt: '直框拼接',
  column: '墙体与立柱',
  corner: '直角连接',
  side: '端部侧接',
  seam: '竖缝侧接',
  raised: '抬高侧接',
  arch: '拱带接墙',
};
const scene = ref<keyof Connections>('bolt');
function requiredPart(index: number) {
  if (index === 0) return '主件';
  if (index === 1 && scene.value !== 'bolt' && scene.value !== 'column') {
    return '连接螺丝';
  }
  return '';
}
type Row = DesignBomAccessory & { index: number };
const [Grid, grid] = useVbenVxeGrid<Row>({
  tableTitle: '连接配件',
  tableTitleHelp:
    '由系统识别可用孔位及有效连接位置，每种物料按有效位置数乘以单点用量计入清单。',
  gridClass: 'p-0',
  gridOptions: {
    columns: [
      { title: '用途', width: 130, slots: { default: 'part' } },
      { field: 'sku', title: '料号', minWidth: 150 },
      { field: 'name', title: '名称', minWidth: 170 },
      { field: 'spec', title: '规格', minWidth: 120 },
      { field: 'quantity', title: '单点用量', width: 100 },
      { field: 'unit', title: '单位', width: 80 },
      { title: '示例（3 个位置）', width: 160, slots: { default: 'example' } },
      {
        title: '操作',
        width: 96,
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
  () => connections.value[scene.value],
  (list) =>
    grid.setGridOptions({
      data: list.map((entry, index) => ({ ...entry, index })),
    }),
  { immediate: true, deep: true },
);
let selected: number | undefined;
const [Editor, form] = useVbenForm({
  wrapperClass: 'grid-cols-1',
  showDefaultActions: false,
  schema: [
    {
      fieldName: 'sku',
      component: 'Select',
      label: '料号',
      componentProps: () => materialOptions(),
      rules: 'required',
    },
    {
      fieldName: 'name',
      component: 'Input',
      label: '物料名称',
      componentProps: { maxlength: 200 },
      rules: 'required',
    },
    {
      fieldName: 'spec',
      component: 'Input',
      label: '规格',
      componentProps: { maxlength: 120 },
    },
    {
      fieldName: 'quantity',
      component: 'InputNumber',
      label: '单点用量',
      componentProps: { min: 1, max: 1000, precision: 0 },
      rules: 'required',
    },
    {
      fieldName: 'unit',
      component: 'Input',
      label: '单位',
      componentProps: { maxlength: 12 },
      rules: 'required',
    },
  ],
  async handleSubmit(values) {
    if (props.disabled) return;
    const entry = {
      sku: String(values.sku).trim(),
      name: String(values.name).trim(),
      spec: String(values.spec ?? '').trim(),
      quantity: Number(values.quantity),
      unit: String(values.unit).trim(),
    };
    if (!entry.sku || !entry.name || !entry.unit) {
      message.error('名称、料号和单位不能为空');
      return;
    }
    const list = connections.value[scene.value];
    if (selected === undefined) list.push(entry);
    else list[selected] = entry;
    await modal.close();
  },
});
const [Modal, modal] = useVbenModal({
  confirmText: '应用到草稿',
  onConfirm: () => form.validateAndSubmit(),
});
async function edit(index?: number) {
  selected = index;
  modal
    .setState({
      title: `${index === undefined ? '添加' : '编辑'}配件 · ${scenes[scene.value]}`,
      confirmDisabled: true,
    })
    .open();
  await form.reset();
  await form.setValues(
    index === undefined
      ? { quantity: 1, unit: '件' }
      : { ...connections.value[scene.value][index] },
  );
  modal.setState({ confirmDisabled: false });
}
</script>
<template>
  <Grid>
    <template #toolbar-actions>
      <div class="flex flex-wrap items-center gap-3">
        连接方式
        <VbenSelect
          v-model="scene"
          class="w-52"
          :options="
            Object.entries(scenes).map(([value, label]) => ({ label, value }))
          "
        />
        <Button
          type="primary"
          :disabled="disabled || connections[scene].length >= 20"
          @click="edit()"
        >
          添加配件
        </Button>
      </div>
    </template>
    <template #part="{ row }">
      {{
        requiredPart(row.index)
          ? `${requiredPart(row.index)}（必需）`
          : '配套物料'
      }}
    </template>
    <template #example="{ row }">
      3 × {{ row.quantity }} = {{ 3 * row.quantity }} {{ row.unit }}
    </template>
    <template #actions="{ row }">
      <Tooltip title="编辑">
        <Button
          type="link"
          size="small"
          aria-label="编辑"
          :disabled="disabled"
          @click="edit(row.index)"
        >
          <span class="icon-[lucide--pencil]"></span>
        </Button>
      </Tooltip>
      <Popconfirm
        title="从草稿移除该配件？"
        :disabled="disabled || !!requiredPart(row.index)"
        @confirm="connections[scene].splice(row.index, 1)"
      >
        <Tooltip title="删除">
          <Button
            danger
            type="link"
            size="small"
            aria-label="删除"
            :disabled="disabled || !!requiredPart(row.index)"
          >
            <span class="icon-[lucide--trash-2]"></span>
          </Button>
        </Tooltip>
      </Popconfirm>
    </template>
  </Grid>
  <Modal><Editor /></Modal>
</template>
