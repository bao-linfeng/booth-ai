<script setup lang="ts">
import type { TableColumnsType } from 'ant-design-vue';

import type { DesignBomDetail, DesignBomRow } from '#/api/core/design/bom';

import { ref, shallowRef } from 'vue';

import { useVbenModal } from '@vben/common-ui';

import { Alert, Spin, Table } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { getDesignBomVersionApi } from '#/api/core/design/bom';

interface DetailValues {
  boothSize: string;
  designId: string;
  heights: string;
  name: string;
  username: string;
  versions: string;
}

const detail = shallowRef<DesignBomDetail>();
const loading = ref(false);
const loadFailed = ref(false);
let request = 0;

const [DetailForm, formApi] = useVbenForm<DetailValues>({
  commonConfig: { componentProps: { readonly: true } },
  layout: 'vertical',
  schema: [
    { component: 'Input', fieldName: 'name', label: '设计' },
    { component: 'Input', fieldName: 'username', label: '用户名' },
    { component: 'Input', fieldName: 'designId', label: '设计 ID' },
    { component: 'Input', fieldName: 'versions', label: '清单 / 规则版本' },
    { component: 'Input', fieldName: 'boothSize', label: '展台尺寸' },
    { component: 'Input', fieldName: 'heights', label: '搭建高度 / 限高' },
  ],
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1 sm:grid-cols-2',
});

const [Modal, modalApi] = useVbenModal({
  class: 'w-[min(1000px,95vw)]',
  destroyOnClose: false,
  footer: false,
  onOpenChange: (isOpen) => {
    if (!isOpen) request++;
  },
  title: '设计清单详情',
});

const materialColumns: TableColumnsType<DesignBomRow> = [
  { title: '分类', dataIndex: 'group', width: 110 },
  { title: '物料', dataIndex: 'name', width: 170 },
  { title: '料号', dataIndex: 'sku', width: 145 },
  { title: '规格', dataIndex: 'spec', width: 200 },
  { title: '数量', dataIndex: 'qty', width: 75 },
  { title: '单位', dataIndex: 'unit', width: 65 },
  { title: '使用位置', dataIndex: 'location', width: 220 },
];

async function open(id: string) {
  const current = ++request;
  detail.value = undefined;
  loadFailed.value = false;
  loading.value = true;
  modalApi.open();

  try {
    const value = await getDesignBomVersionApi(id);
    if (current !== request) return;

    await formApi.reset({
      values: {
        boothSize: `${value.layout.width} × ${value.layout.depth} mm`,
        designId: value.designId,
        heights: `${value.bom.heightMm} / ${value.layout.height} mm`,
        name: value.name,
        username: value.username,
        versions: `v${value.revision} / v${value.bom.ruleVersion}`,
      },
    });
    if (current === request) detail.value = value;
  } catch {
    if (current === request) loadFailed.value = true;
  } finally {
    if (current === request) loading.value = false;
  }
}

defineExpose({ open });
</script>

<template>
  <Modal>
    <div
      v-if="loading"
      class="grid min-h-32 place-content-center"
      role="status"
    >
      <Spin tip="正在加载清单" />
    </div>
    <Alert
      v-else-if="loadFailed"
      type="error"
      show-icon
      message="暂时无法读取此版本，请关闭后重试。"
    />

    <div v-show="detail">
      <DetailForm />
      <template v-if="detail">
        <h3 class="mb-2 mt-4 font-medium">物料明细</h3>
        <Table
          size="small"
          :columns="materialColumns"
          :data-source="
            detail.bom.rows.map((row, index) => ({ ...row, key: index }))
          "
          :pagination="false"
          :scroll="{ x: 985, y: 390 }"
        />
        <template v-if="detail.bom.notes.length">
          <h3 class="mb-2 mt-4 font-medium">待核对项目</h3>
          <ul class="list-disc space-y-1 pl-5">
            <li v-for="note in detail.bom.notes" :key="note">{{ note }}</li>
          </ul>
        </template>
      </template>
    </div>
  </Modal>
</template>
