<script setup lang="ts">
import type {
  MaterialMapping,
  PendingMaterial,
} from '#/api/core/design/promotion';

import { computed, onMounted, ref } from 'vue';

import { useAccess } from '@vben/access';
import { Page, useVbenModal } from '@vben/common-ui';

import {
  Alert,
  Button,
  message,
  Modal,
  Select,
  Tag,
  Tooltip,
} from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  deleteMaterialMapping,
  listMaterialMappings,
  saveMaterialMapping,
} from '#/api/core/design/promotion';
import {
  getDictionaryItemsApi,
  getDictionaryListApi,
} from '#/api/core/dictionaries';

type Row = Partial<MaterialMapping> &
  Partial<PendingMaterial> &
  Pick<MaterialMapping, 'sku'> & { pending?: boolean };

const { hasAccessByCodes } = useAccess();
const writable = computed(() =>
  hasAccessByCodes(['design-material-mappings.update']),
);
const systems = ref<{ label: string; value: string }[]>([]);
const system = ref<string>();
const loading = ref(false);
const failed = ref(false);
const saving = ref(false);
const mappings = ref<MaterialMapping[]>([]);
const kinds = { count: '件', length: '长度（m）', area: '面积（m²）' };

const [Grid, gridApi] = useVbenVxeGrid<Row>({
  tableTitle: '物料映射',
  gridOptions: {
    columns: [
      { field: 'sku', title: '工程 SKU', minWidth: 160 },
      {
        field: 'productName',
        title: '待处理物料',
        minWidth: 170,
        slots: { default: 'pending' },
      },
      { field: 'erpCode', title: 'ERP 编码', minWidth: 135 },
      { field: 'productModel', title: '产品型号', minWidth: 145 },
      { field: 'sourceUnit', title: '原单位', width: 90 },
      {
        field: 'measurementKind',
        title: '计价单位',
        minWidth: 120,
        formatter: ({ row }: { row: Row }) =>
          row.measurementKind ? kinds[row.measurementKind] : '—',
      },
      { field: 'factor', title: '换算系数', width: 110 },
      {
        field: 'action',
        title: '操作',
        width: 100,
        fixed: 'right',
        slots: { default: 'action' },
      },
    ],
    pagerConfig: { enabled: false },
    proxyConfig: { enabled: false },
    toolbarConfig: { refresh: false },
    height: 'auto',
  },
});

async function load() {
  if (loading.value) return;
  failed.value = false;
  loading.value = true;
  gridApi.setGridOptions({ data: [] });
  mappings.value = [];
  try {
    if (systems.value.length === 0) {
      const result = await getDictionaryListApi({
        code: 'product_system',
        enabled: true,
        page: 1,
        pageSize: 100,
      });
      const dict = result.data.find((d) => d.code === 'product_system');
      const entries = dict ? await getDictionaryItemsApi(dict.id) : [];
      systems.value = entries
        .filter((item) => item.enabled)
        .map((item) => ({ label: item.itemLabel, value: item.id }));
      system.value = systems.value[0]?.value;
    }
    if (!system.value) return;
    const { items, pending } = await listMaterialMappings(system.value);
    mappings.value = items;
    gridApi.setGridOptions({
      data: [...pending.map((row) => ({ ...row, pending: true })), ...items],
    });
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const [Form, formApi] = useVbenForm({
  wrapperClass: 'grid-cols-1',
  commonConfig: { labelWidth: 100 },
  showDefaultActions: false,
  schema: [
    {
      fieldName: 'sku',
      label: '工程 SKU',
      component: 'Input',
      rules: 'required',
    },
    {
      fieldName: 'erpCode',
      label: 'ERP 编码',
      component: 'Input',
      rules: 'required',
    },
    {
      fieldName: 'productModel',
      label: '产品型号',
      component: 'Input',
      rules: 'required',
    },
    { fieldName: 'sourceUnit', label: '原单位', component: 'Input' },
    {
      fieldName: 'measurementKind',
      label: '计价单位',
      component: 'Select',
      componentProps: {
        allowClear: true,
        options: Object.entries(kinds).map(([value, label]) => ({
          value,
          label,
        })),
      },
    },
    {
      fieldName: 'factor',
      label: '换算系数',
      component: 'InputNumber',
      componentProps: { min: 0, class: 'w-full' },
    },
  ],
  handleSubmit: async (values) => {
    if (!writable.value || saving.value || !system.value) return;
    const sku = String(values.sku ?? '').trim();
    const erpCode = String(values.erpCode ?? '').trim();
    const productModel = String(values.productModel ?? '').trim();
    if (!sku || !erpCode || !productModel)
      return message.warning('请填写工程 SKU、ERP 编码和产品型号');
    if (!editing.value && mappings.value.some((m) => m.sku === sku))
      return message.warning('该 SKU 已有映射，请使用编辑操作');
    const input: MaterialMapping = { sku, erpCode, productModel };
    const sourceUnit = String(values.sourceUnit ?? '').trim();
    const measurementKind =
      values.measurementKind as MaterialMapping['measurementKind'];
    const factor = values.factor;
    if (
      sourceUnit ||
      measurementKind ||
      (factor !== null && factor !== undefined)
    ) {
      if (
        !sourceUnit ||
        !measurementKind ||
        typeof factor !== 'number' ||
        factor <= 0
      )
        return message.warning('请同时填写原单位、计价单位和正数换算系数');
      Object.assign(input, { sourceUnit, measurementKind, factor });
    }
    saving.value = true;
    modal.setState({ confirmLoading: true });
    try {
      await saveMaterialMapping(system.value, input);
      message.success('物料映射已保存');
      modal.close();
      await load();
    } finally {
      saving.value = false;
      modal.setState({ confirmLoading: false });
    }
  },
});
const editing = ref(false);
const [Editor, modal] = useVbenModal({
  closeOnClickModal: false,
  onConfirm: () => formApi.validateAndSubmitForm(),
});

async function edit(row?: Row) {
  if (!writable.value || !system.value || saving.value) return;
  const existing = mappings.value.find((m) => m.sku === row?.sku);
  editing.value = !!existing;
  modal.setState({
    title: existing ? '编辑物料映射' : '新增物料映射',
    confirmDisabled: true,
  });
  modal.open();
  await formApi.reset();
  formApi.updateSchema([
    { fieldName: 'sku', componentProps: { disabled: !!row } },
  ]);
  if (row)
    await formApi.setValues({
      ...existing,
      sku: row.sku,
      sourceUnit: row.sourceUnit,
    });
  modal.setState({ confirmDisabled: false });
}
function remove(row: Row) {
  const id = system.value;
  if (!id || !writable.value || row.pending) return;
  Modal.confirm({
    title: `删除 ${row.sku} 的映射？`,
    content: '已创建的方案清单保持不变，后续转正将重新匹配。',
    okType: 'danger',
    onOk: async () => {
      await deleteMaterialMapping(id, row.sku);
      message.success('映射已删除');
      await load();
    },
  });
}
</script>
<template>
  <Page auto-content-height>
    <Alert v-if="failed" type="error" message="加载物料映射失败，请重试。" />
    <Grid>
      <template #toolbar-actions>
        <Select
          v-model:value="system"
          class="mr-2 w-56"
          placeholder="选择产品体系"
          :options="systems"
          :disabled="loading"
          @change="load"
        />
        <Button class="mr-2" :loading="loading" @click="load">刷新</Button>
        <Button
          v-if="writable"
          type="primary"
          :disabled="loading || failed || !system"
          @click="edit()"
        >
          新增映射
        </Button>
      </template>
      <template #pending="{ row }">
        <template v-if="row.pending">
          <Tag color="orange">待处理</Tag>
          {{ row.productName }}
        </template>
        <span v-else>—</span>
      </template>
      <template #action="{ row }">
        <template v-if="writable">
          <Tooltip :title="row.pending ? '处理计量' : '编辑'">
            <Button
              type="link"
              size="small"
              :aria-label="row.pending ? '处理计量' : '编辑'"
              @click="edit(row)"
            >
              <span class="icon-[lucide--pencil]" aria-hidden="true"></span>
            </Button>
          </Tooltip>
          <Tooltip v-if="!row.pending" title="删除">
            <Button
              type="link"
              size="small"
              danger
              aria-label="删除"
              @click="remove(row)"
            >
              <span class="icon-[lucide--trash-2]" aria-hidden="true"></span>
            </Button>
          </Tooltip>
        </template>
      </template>
    </Grid>
    <Editor>
      <Alert
        class="mb-4"
        type="info"
        message="仅未识别的单位需要换算。原数量 × 换算系数 = 计价数量（件、m 或 m²）。同一 SKU 仅保存一组换算规则。"
      />
      <Form />
    </Editor>
  </Page>
</template>
