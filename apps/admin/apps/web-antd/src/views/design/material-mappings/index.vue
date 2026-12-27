<script setup lang="ts">
import type {
  MaterialMapping,
  PendingMaterial,
} from '#/api/core/design/promotion';

import { computed, onMounted, ref } from 'vue';

import { useAccess } from '@vben/access';
import { Page, useVbenModal } from '@vben/common-ui';
import { downloadFileFromBlob } from '@vben/utils';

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
  downloadCatalog,
  listMaterialMappings,
  saveMaterialMapping,
} from '#/api/core/design/promotion';
import {
  getDictionaryItemsApi,
  getDictionaryListApi,
} from '#/api/core/dictionaries';

import { currencyScales, decimalPattern } from '../../projects/quotation-math';
import CatalogImport from './CatalogImport.vue';
import { bases, kinds } from './labels';

type Row = Partial<MaterialMapping> & { sku: string; pending?: boolean };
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
const pendingRows = ref<PendingMaterial[]>([]);
const references = ref(new Map<string, string[]>());
const importer = ref<InstanceType<typeof CatalogImport>>();
const options = (map: Record<string, string>) =>
  Object.entries(map).map(([value, label]) => ({ value, label }));
let filters: Record<string, unknown> = {};
function rowStatus(row: Row) {
  if (row.pending) return 'pending';
  return row.enabled ? 'enabled' : 'disabled';
}
function filterRows() {
  const search = (field: string) =>
    String(filters[field] ?? '')
      .trim()
      .toLowerCase();
  const rows: Row[] = [
    ...pendingRows.value.map((row) => ({ ...row, pending: true })),
    ...mappings.value,
  ];
  gridApi.setGridOptions({
    data: rows.filter(
      (row) =>
        (['sku', 'productName', 'erpCode'] as const).every((k) =>
          String(row[k] ?? '')
            .toLowerCase()
            .includes(search(k)),
        ) &&
        (!filters.status || filters.status === rowStatus(row)) &&
        (!filters.price ||
          filters.price === (row.referencePrice ? 'priced' : 'missing')) &&
        (!filters.unit || !row.defaultUnit),
    ),
  });
}
async function download(template: boolean) {
  if (!system.value) return;
  const source = await downloadCatalog(system.value, template);
  downloadFileFromBlob({
    source,
    fileName: template ? '物料档案模板.xlsx' : '物料档案.xlsx',
  });
}
const [Grid, gridApi] = useVbenVxeGrid<Row>({
  tableTitle: '物料档案',
  formOptions: {
    showDefaultActions: false,
    showCollapseButton: false,
    handleValuesChange(values) {
      filters = values;
      filterRows();
    },
    schema: [
      {
        fieldName: 'sku',
        label: 'SKU',
        component: 'Input',
        componentProps: { allowClear: true },
      },
      {
        fieldName: 'productName',
        label: '物料名称',
        component: 'Input',
        componentProps: { allowClear: true },
      },
      {
        fieldName: 'erpCode',
        label: 'ERP 编码',
        component: 'Input',
        componentProps: { allowClear: true },
      },
      {
        fieldName: 'status',
        label: '状态',
        component: 'Select',
        componentProps: {
          allowClear: true,
          options: options({
            pending: '待补录 / 计量',
            enabled: '启用',
            disabled: '停用',
          }),
        },
      },
      {
        fieldName: 'price',
        label: '参考价',
        component: 'Select',
        componentProps: {
          allowClear: true,
          options: options({ missing: '缺价', priced: '已定价' }),
        },
      },
      {
        fieldName: 'unit',
        label: '计价单位',
        component: 'Select',
        componentProps: {
          allowClear: true,
          options: options({ missing: '待补' }),
        },
      },
    ],
  },
  gridOptions: {
    columns: [
      { field: 'sku', title: 'SKU', minWidth: 160 },
      {
        field: 'productName',
        title: '物料名称',
        minWidth: 180,
        slots: { default: 'pending' },
      },
      { field: 'erpCode', title: 'ERP 编码', minWidth: 135 },
      { field: 'productModel', title: '产品型号', minWidth: 145 },
      { field: 'sourceUnit', title: '来源单位', width: 90 },
      {
        field: 'measurementKind',
        title: '计量方式',
        width: 96,
        formatter: ({ row }: { row: Row }) =>
          row.measurementKind ? kinds[row.measurementKind] : '—',
      },
      { field: 'factor', title: '换算系数', width: 110 },
      { field: 'defaultUnit', title: '计价单位', width: 100 },
      {
        field: 'referencePrice',
        title: '参考单价',
        minWidth: 200,
        formatter: ({ row }: { row: Row }) =>
          row.referencePrice
            ? `${row.referenceCurrency} ${row.referencePrice} · ${bases[row.referencePriceBasis ?? '']}`
            : '缺价',
      },
      {
        field: 'enabled',
        title: '状态',
        width: 90,
        slots: { default: 'state' },
      },
      { field: 'remark', title: '备注', minWidth: 140 },
      {
        field: 'references',
        title: '引用',
        width: 90,
        slots: { default: 'references' },
      },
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
  mappings.value = [];
  pendingRows.value = [];
  references.value.clear();
  filterRows();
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
    const {
      items,
      pending,
      references: links = [],
    } = await listMaterialMappings(system.value);
    mappings.value = items;
    pendingRows.value = pending;
    const grouped = new Map<string, string[]>();
    for (const { sku, label } of links) {
      const parts = grouped.get(sku) ?? [];
      parts.push(label);
      grouped.set(sku, parts);
    }
    references.value = grouped;
    filterRows();
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
const editing = ref(false);
const [Form, formApi] = useVbenForm({
  wrapperClass: 'grid-cols-1 md:grid-cols-2',
  commonConfig: { labelWidth: 104 },
  showDefaultActions: false,
  schema: [
    { fieldName: 'sku', label: 'SKU', component: 'Input', rules: 'required' },
    {
      fieldName: 'productName',
      label: '物料名称',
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
    { fieldName: 'sourceUnit', label: '来源单位', component: 'Input' },
    {
      fieldName: 'measurementKind',
      label: '计量方式',
      component: 'Select',
      componentProps: { allowClear: true, options: options(kinds) },
    },
    {
      fieldName: 'factor',
      label: '换算系数',
      component: 'InputNumber',
      componentProps: { min: 0, class: 'w-full' },
    },
    {
      fieldName: 'defaultUnit',
      label: '默认计价单位',
      component: 'Input',
      componentProps: { placeholder: 'm、m² 或计数单位' },
    },
    {
      fieldName: 'referencePrice',
      label: '参考单价',
      component: 'Input',
      componentProps: { allowClear: true, placeholder: '最多 6 位小数' },
    },
    {
      fieldName: 'referenceCurrency',
      label: '币种',
      component: 'Select',
      componentProps: {
        allowClear: true,
        options: Object.keys(currencyScales).map((value) => ({
          label: value,
          value,
        })),
      },
    },
    {
      fieldName: 'referencePriceBasis',
      label: '含税口径',
      component: 'Select',
      componentProps: { allowClear: true, options: options(bases) },
    },
    {
      fieldName: 'enabled',
      label: '启用',
      component: 'Switch',
      defaultValue: true,
    },
    { fieldName: 'remark', label: '备注', component: 'Input' },
  ],
  handleSubmit: async (values) => {
    const id = system.value;
    if (!id || !writable.value || saving.value) return;
    const clean = (value: unknown) => String(value ?? '').trim() || null;
    const erpCode = clean(values.erpCode);
    const productModel = clean(values.productModel);
    const productName = clean(values.productName);
    const sku = clean(values.sku);
    if (!sku || !erpCode || !productName || !productModel)
      return message.warning('请填写 SKU、物料名称、ERP 编码和产品型号');
    const existing = mappings.value.find((m) => m.sku === sku);
    if (!editing.value && existing)
      return message.warning('该 SKU 已有档案，请使用编辑操作');
    const referencePrice = clean(values.referencePrice);
    const defaultUnit = clean(values.defaultUnit);
    const referenceCurrency = clean(values.referenceCurrency);
    const referencePriceBasis = clean(values.referencePriceBasis);
    if (
      (referencePrice || referenceCurrency || referencePriceBasis) &&
      (!defaultUnit ||
        !referencePrice ||
        !decimalPattern.test(referencePrice) ||
        !referenceCurrency ||
        !referencePriceBasis)
    )
      return message.warning('请核对参考单价、币种、含税口径和默认计价单位');
    const input: MaterialMapping = {
      sku,
      erpCode,
      productModel,
      productName,
      referencePrice,
      referenceCurrency,
      referencePriceBasis,
      defaultUnit,
      remark: clean(values.remark),
      enabled: values.enabled !== false,
    };
    const sourceUnit = clean(values.sourceUnit);
    const measurementKind =
      values.measurementKind as MaterialMapping['measurementKind'];
    const factor = values.factor;
    if (
      defaultUnit ||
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
        return message.warning('请同时填写来源单位、计量方式和正数换算系数');
      Object.assign(input, { sourceUnit, measurementKind, factor });
    }
    saving.value = true;
    modal.setState({ confirmLoading: true });
    try {
      if (!input.enabled && existing?.enabled) {
        const proceed = await new Promise<boolean>((resolve) =>
          Modal.confirm({
            title: `确认停用 ${sku}？`,
            content: `停用后不能新增选择，已有快照保留。当前引用 ${
              references.value.get(sku)?.join('、') || '无'
            }`,
            onOk: () => resolve(true),
            onCancel: () => resolve(false),
          }),
        );
        if (!proceed) return;
      }
      await saveMaterialMapping(id, { ...input, createOnly: !editing.value });
      message.success('物料档案已保存');
      modal.close();
      await load();
    } finally {
      saving.value = false;
      modal.setState({ confirmLoading: false });
    }
  },
});
const [Editor, modal] = useVbenModal({
  closeOnClickModal: false,
  onConfirm: () => formApi.validateAndSubmitForm(),
});
async function edit(row?: Row) {
  if (!writable.value || !system.value || saving.value) return;
  const existing = mappings.value.find((m) => m.sku === row?.sku);
  editing.value = !!existing;
  modal.setState({
    title: existing ? '编辑物料档案' : '新增物料档案',
    confirmDisabled: true,
  });
  modal.open();
  await formApi.reset();
  formApi.updateSchema([
    { fieldName: 'sku', componentProps: { disabled: !!row } },
  ]);
  await formApi.setValues({
    enabled: true,
    ...row,
    ...existing,
    sourceUnit: row?.sourceUnit || existing?.sourceUnit,
  });
  modal.setState({ confirmDisabled: false });
}
function showReferences(sku: string) {
  Modal.info({
    title: `${sku} 的引用`,
    content: references.value.get(sku)?.join('、'),
  });
}
function remove(row: Row) {
  const id = system.value;
  if (!id || !writable.value || row.pending) return;
  Modal.confirm({
    title: `删除 ${row.sku} 的档案？`,
    content: '已引用的档案只能停用。',
    okType: 'danger',
    onOk: async () => {
      await deleteMaterialMapping(id, row.sku);
      message.success('档案已删除');
      await load();
    },
  });
}
</script>
<template>
  <Page auto-content-height>
    <Alert v-if="failed" type="error" message="加载物料档案失败，请重试。" />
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
          class="mr-2"
          :disabled="loading || failed || !system"
          @click="download(false)"
        >
          导出当前体系
        </Button>
        <template v-if="writable">
          <Button
            class="mr-2"
            :disabled="loading || failed || !system"
            @click="download(true)"
          >
            下载模板
          </Button>
          <Button
            class="mr-2"
            :disabled="loading || failed || !system"
            @click="importer?.open()"
          >
            批量导入
          </Button>
          <Button
            type="primary"
            :disabled="loading || failed || !system"
            @click="edit()"
          >
            新增档案
          </Button>
        </template>
      </template>
      <template #pending="{ row }">{{ row.productName || '—' }}</template>
      <template #state="{ row }">
        <Tag v-if="row.pending" color="orange">待处理</Tag><Tag v-else :color="row.enabled ? 'green' : 'default'">
          {{ row.enabled ? '启用' : '停用' }}
        </Tag>
      </template>
      <template #references="{ row }">
        <Button
          v-if="references.has(row.sku)"
          type="link"
          size="small"
          @click="showReferences(row.sku)"
        >
          {{ references.get(row.sku)?.length }} 项
</Button><span v-else>—</span>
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
          <Tooltip
            v-if="!row.pending"
            :title="references.has(row.sku) ? '已被引用，可编辑停用' : '删除'"
          >
            <Button
              type="link"
              size="small"
              danger
              aria-label="删除"
              :disabled="references.has(row.sku)"
              @click="remove(row)"
            >
              <span class="icon-[lucide--trash-2]" aria-hidden="true"></span>
            </Button>
          </Tooltip>
        </template>
      </template>
    </Grid>
    <Editor class="w-[780px]">
      <Alert
        class="mb-4"
        type="info"
        message="来源数量 × 系数 = 计价数量。标准单位按固定系数换算一次，例如 mm 到 m 填 0.001。参考单价仅供后台核价。"
      /><Form />
    </Editor>
    <CatalogImport
      v-if="system && writable"
      ref="importer"
      :system="system"
      @reload="load"
    />
  </Page>
</template>
