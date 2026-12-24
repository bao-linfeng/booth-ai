<script setup lang="ts">
import type { DesignBomDetail, DesignBomRow } from '#/api/core/design/bom';

import { ref, shallowRef } from 'vue';

import { useVbenModal } from '@vben/common-ui';

import { Alert, Spin } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { useVbenVxeGrid } from '#/adapter/vxe-table';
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
  commonConfig: { componentProps: { disabled: true } },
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

const [MaterialGrid] = useVbenVxeGrid<DesignBomRow>({
  gridOptions: {
    columns: [
      { field: 'group', title: '分类', minWidth: 100 },
      { field: 'name', title: '物料', minWidth: 150 },
      { field: 'sku', title: '料号', minWidth: 110 },
      { field: 'spec', title: '规格', minWidth: 180 },
      { field: 'qty', title: '数量', width: 75 },
      { field: 'unit', title: '单位', width: 65 },
      { field: 'location', title: '使用位置', minWidth: 210 },
      { title: '计算依据', minWidth: 260, slots: { default: 'basis' } },
    ],
    pagerConfig: { enabled: false },
    showOverflow: false,
  },
});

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
        <MaterialGrid :table-data="detail.bom.rows">
          <template #basis="{ row }">
            <details v-if="row.basis?.length">
              <summary class="cursor-pointer">
                查看 {{ row.basis.length }} 条依据
              </summary>
              <div v-for="(item, index) in row.basis" :key="index" class="mt-2">
                {{ item.location }} · {{ item.rule }}
                <div>{{ item.formula }} → {{ item.qty }} {{ row.unit }}</div>
              </div>
            </details>
            <span v-else>此版本未记录计算依据</span>
          </template>
        </MaterialGrid>
      </template>
    </div>
  </Modal>
</template>
