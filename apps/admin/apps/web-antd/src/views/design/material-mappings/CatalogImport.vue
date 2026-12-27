<script setup lang="ts">
import type { CatalogPreview } from '#/api/core/design/promotion';

import { ref } from 'vue';

import { useVbenModal } from '@vben/common-ui';

import { Alert, Button, message, Table, Upload } from 'ant-design-vue';

import { importCatalog } from '#/api/core/design/promotion';

import { bases, kinds } from './labels';
const props = defineProps<{ system: string }>();
const emit = defineEmits<{ reload: [] }>();
const file = ref<File>();
const preview = ref<CatalogPreview>();
const loading = ref(false);
const columns = [
  { title: '行号', dataIndex: 'row', width: 64 },
  { title: '处理', dataIndex: 'action', width: 64 },
  { title: 'SKU', dataIndex: ['item', 'sku'] },
  { title: '物料名称', dataIndex: ['item', 'productName'] },
  { title: 'ERP 编码', dataIndex: ['item', 'erpCode'] },
  { title: '型号', dataIndex: ['item', 'productModel'] },
  { title: '来源单位', dataIndex: ['item', 'sourceUnit'] },
  {
    title: '计量方式',
    dataIndex: ['item', 'measurementKind'],
    customRender: ({ text }: { text: string }) => kinds[text] ?? '—',
  },
  { title: '系数', dataIndex: ['item', 'factor'] },
  { title: '计价单位', dataIndex: ['item', 'defaultUnit'] },
  { title: '参考单价', dataIndex: ['item', 'referencePrice'] },
  { title: '币种', dataIndex: ['item', 'referenceCurrency'] },
  {
    title: '含税口径',
    dataIndex: ['item', 'referencePriceBasis'],
    customRender: ({ text }: { text: string }) => bases[text] ?? '—',
  },
  {
    title: '启用',
    dataIndex: ['item', 'enabled'],
    customRender: ({ text }: { text: boolean }) => (text ? '是' : '否'),
  },
  { title: '备注', dataIndex: ['item', 'remark'] },
  { title: '提示', dataIndex: 'message', fixed: 'right' as const, width: 225 },
];
const [Dialog, modal] = useVbenModal({
  title: '批量导入物料档案',
  closeOnClickModal: false,
  onConfirm: async () => {
    if (!preview.value?.valid || !file.value || loading.value) return;
    loading.value = true;
    modal.setState({ confirmLoading: true });
    try {
      const result = await importCatalog(
        props.system,
        file.value,
        preview.value.hash,
      );
      if (result.committed) {
        message.success(`已导入 ${result.results.length} 条物料档案`);
        modal.close();
        emit('reload');
      }
    } finally {
      loading.value = false;
      modal.setState({ confirmLoading: false });
    }
  },
});
function open() {
  preview.value = undefined;
  file.value = undefined;
  modal.setState({ confirmDisabled: true, confirmText: '确认导入' });
  modal.open();
}
async function beforeUpload(selected: File) {
  if (loading.value) return false;
  file.value = selected;
  preview.value = undefined;
  modal.setState({ confirmDisabled: true });
  if (
    selected.size > 20 * 1024 * 1024 ||
    !selected.name.toLowerCase().endsWith('.xlsx')
  ) {
    message.warning('请选择 20 MB 以内的 .xlsx 文件');
    return false;
  }
  loading.value = true;
  try {
    preview.value = await importCatalog(props.system, selected);
    modal.setState({ confirmDisabled: !preview.value.valid });
  } finally {
    loading.value = false;
  }
  return false;
}
defineExpose({ open });
</script>
<template>
  <Dialog class="w-[1100px]">
    <Alert
      type="warning"
      message="同一产品体系按 SKU 整行覆盖，空值会清除原字段，未列出的物料保持不变。重复和错误行需要先修正并重新预览。"
    />
    <Upload
      accept=".xlsx"
      :show-upload-list="false"
      :disabled="loading"
      :before-upload="beforeUpload"
    >
      <Button class="my-3" :loading="loading">选择文件并预览</Button>
    </Upload>
    <span class="ml-2">{{ file?.name }}</span>
    <Table
      v-if="preview"
      size="small"
      :columns="columns"
      :data-source="preview.results"
      row-key="row"
      :scroll="{ x: 1900 }"
    />
  </Dialog>
</template>
