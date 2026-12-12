<script setup lang="ts">
import type { Fs62BomDetail, Fs62BomVersion } from '#/api/core/fs62-bom';

import { ref } from 'vue';

import { Page, useVbenModal } from '@vben/common-ui';
import { downloadFileFromBlob, formatDateTime } from '@vben/utils';

import {
  Alert,
  Button,
  Descriptions,
  DescriptionsItem,
  message,
  Spin,
  Table,
} from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  downloadFs62BomVersionApi,
  getFs62BomVersionApi,
  listFs62BomVersionsApi,
} from '#/api/core/fs62-bom';

const [Grid] = useVbenVxeGrid<Fs62BomVersion>({
  formOptions: {
    schema: [
      {
        component: 'Input',
        fieldName: 'keyword',
        label: '关键词',
        componentProps: {
          allowClear: true,
          placeholder: '方案名称、用户名或方案 ID',
          maxlength: 100,
        },
      },
    ],
  },
  gridOptions: {
    height: 'auto',
    showOverflow: 'tooltip',
    toolbarConfig: { refresh: true },
    pagerConfig: { pageSize: 20, pageSizes: [10, 20, 50, 100] },
    columns: [
      { field: 'name', title: '方案名称', minWidth: 170 },
      { field: 'username', title: '用户名', minWidth: 120 },
      {
        field: 'revision',
        title: '清单版本',
        width: 95,
        slots: { default: 'revision' },
      },
      { field: 'frames', title: '实体框（片）', width: 105 },
      { field: 'fixtures', title: '展具（件）', width: 100 },
      { field: 'area', title: '地毯（m²）', width: 100 },
      {
        field: 'createdAt',
        title: '保存时间',
        minWidth: 155,
        slots: { default: 'createdAt' },
      },
      {
        title: '操作',
        width: 155,
        fixed: 'right',
        slots: { default: 'actions' },
      },
    ],
    proxyConfig: {
      ajax: {
        query: (
          { page }: { page: { currentPage: number; pageSize: number } },
          formValues: { keyword?: string },
        ) =>
          listFs62BomVersionsApi({
            keyword: formValues.keyword?.trim() || undefined,
            page: page.currentPage,
            pageSize: page.pageSize,
          }),
      },
    },
  },
});

const detail = ref<Fs62BomDetail>();
const detailLoading = ref(false);
const detailError = ref(false);
const downloading = ref<string>();
let request = 0;
const [DetailModal, modalApi] = useVbenModal({
  title: 'FS62 方案清单',
  footer: false,
  class: 'w-[min(1000px,95vw)]',
  onClosed: () => {
    request++;
    detail.value = undefined;
  },
});

const materialColumns = [
  { title: '分类', dataIndex: 'group', width: 110 },
  { title: '物料', dataIndex: 'name', width: 170 },
  { title: '料号', dataIndex: 'sku', width: 145 },
  { title: '规格', dataIndex: 'spec', width: 200 },
  { title: '数量', dataIndex: 'qty', width: 75 },
  { title: '单位', dataIndex: 'unit', width: 65 },
  { title: '使用位置', dataIndex: 'location', width: 220 },
];

async function openVersion(row: Fs62BomVersion) {
  const current = ++request;
  detail.value = undefined;
  detailError.value = false;
  detailLoading.value = true;
  modalApi.open();
  try {
    const value = await getFs62BomVersionApi(row.id);
    if (current === request) detail.value = value;
  } catch {
    if (current === request) detailError.value = true;
  } finally {
    if (current === request) detailLoading.value = false;
  }
}

async function download(row: Fs62BomVersion) {
  if (downloading.value) return;
  downloading.value = row.id;
  try {
    const blob = await downloadFs62BomVersionApi(row.id);
    if (blob.size === 0 || !blob.type.includes('spreadsheetml'))
      throw new Error('Invalid XLSX');
    const name = row.name.replaceAll(/[<>:"/\\|?*]/g, '_');
    downloadFileFromBlob({
      source: blob,
      fileName: `${name}_v${row.revision}_方案清单.xlsx`,
    });
  } catch {
    message.error('下载方案清单失败，请重试。');
  } finally {
    downloading.value = undefined;
  }
}
</script>

<template>
  <Page auto-content-height title="FS62 方案清单">
    <Grid>
      <template #revision="{ row }">v{{ row.revision }}</template>
      <template #createdAt="{ row }">
{{
        formatDateTime(row.createdAt)
      }}
</template>
      <template #actions="{ row }">
        <Button type="link" size="small" @click="openVersion(row)">查看</Button>
        <Button
          type="link"
          size="small"
          :loading="downloading === row.id"
          :disabled="Boolean(downloading && downloading !== row.id)"
          @click="download(row)"
          >
下载 Excel
</Button>
      </template>
    </Grid>

    <DetailModal>
      <div
        v-if="detailLoading"
        class="grid min-h-32 place-content-center"
        role="status"
      >
        <Spin tip="正在加载清单" />
      </div>
      <Alert
        v-else-if="detailError"
        type="error"
        show-icon
        message="暂时无法读取此版本，请关闭后重试。"
      />
      <template v-else-if="detail">
        <Descriptions size="small" bordered :column="2" class="mb-4">
          <DescriptionsItem label="方案">{{ detail.name }}</DescriptionsItem>
          <DescriptionsItem label="用户名">
{{
            detail.username
          }}
</DescriptionsItem>
          <DescriptionsItem label="方案 ID">
{{
            detail.designId
          }}
</DescriptionsItem>
          <DescriptionsItem label="清单 / 规则版本">
v{{ detail.revision }} / v{{
              detail.bom.ruleVersion
            }}
</DescriptionsItem>
          <DescriptionsItem label="展台尺寸">
{{ detail.layout.width }} ×
            {{ detail.layout.depth }} mm
</DescriptionsItem>
          <DescriptionsItem label="搭建高度 / 限高">
{{ detail.bom.heightMm }} /
            {{ detail.layout.height }} mm
</DescriptionsItem>
        </Descriptions>
        <Table
          size="small"
          :columns="materialColumns"
          :data-source="
            detail.bom.rows.map((row, index) => ({ ...row, key: index }))
          "
          :pagination="false"
          :scroll="{ x: 985, y: 390 }"
        />
        <h3 class="mb-1 mt-4 font-medium">待核对项目</h3>
        <ul class="list-disc space-y-1 pl-5">
          <li v-for="note in detail.bom.notes" :key="note">{{ note }}</li>
        </ul>
      </template>
    </DetailModal>
  </Page>
</template>
