<script setup lang="ts">
import type {
  Fs62ModelJob,
  Fs62ModelJobStatus,
} from '#/api/core/fs62-model-jobs';

import { ref } from 'vue';

import { Page } from '@vben/common-ui';
import { formatDateTime } from '@vben/utils';

import {
  Button,
  Descriptions,
  DescriptionsItem,
  Drawer,
  Image,
  Spin,
  Tag,
  Tooltip,
} from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  getFs62ModelJobApi,
  listFs62ModelJobsApi,
} from '#/api/core/fs62-model-jobs';

import Fs62ModelViewer from './components/Fs62ModelViewer.vue';

const props = defineProps<{ structureOnly?: boolean }>();

const labels: Record<Fs62ModelJobStatus, string> = {
  pending: '待处理',
  queued: '排队中',
  running: '生成中',
  succeeded: '成功',
  failed: '失败',
};
const colors: Record<Fs62ModelJobStatus, string> = {
  pending: 'default',
  queued: 'blue',
  running: 'processing',
  succeeded: 'success',
  failed: 'error',
};
const statusOptions = Object.entries(labels).map(([value, label]) => ({
  value,
  label,
}));
const [Grid] = useVbenVxeGrid<Fs62ModelJob>({
  formOptions: {
    schema: [
      {
        component: 'Input',
        fieldName: 'username',
        label: '用户名',
        componentProps: { allowClear: true, placeholder: '请输入用户名' },
      },
      {
        component: 'Input',
        fieldName: 'jobId',
        label: '任务 ID',
        componentProps: { allowClear: true, placeholder: '请输入任务 ID' },
      },
      {
        component: 'Input',
        fieldName: 'designId',
        label: '设计 ID',
        componentProps: { allowClear: true, placeholder: '请输入设计 ID' },
      },
      {
        component: 'Select',
        fieldName: 'status',
        label: '状态',
        componentProps: { options: statusOptions, allowClear: true },
      },
    ],
  },
  gridOptions: {
    height: 'auto',
    showOverflow: 'tooltip',
    toolbarConfig: { refresh: true },
    columns: [
      { field: 'id', title: '任务 ID', minWidth: 280 },
      {
        field: 'designId',
        title: '设计 ID',
        minWidth: 280,
        slots: { default: 'design' },
      },
      {
        field: 'structureOnly',
        title: '模型类型',
        width: 100,
        formatter: ({ row }: { row: Fs62ModelJob }) =>
          row.structureOnly ? '结构模型' : '完整模型',
        visible: !props.structureOnly,
      },
      { field: 'username', title: '用户名', minWidth: 130 },
      {
        field: 'status',
        title: '状态',
        width: 110,
        slots: { default: 'status' },
      },
      { field: 'errorCode', title: '错误码', minWidth: 150 },
      {
        field: 'createdAt',
        title: '创建时间',
        minWidth: 160,
        formatter: 'formatDateTime',
      },
      {
        field: 'action',
        fixed: 'right',
        title: '操作',
        width: 80,
        slots: { default: 'action' },
      },
    ],
    pagerConfig: { enabled: true, pageSize: 20, pageSizes: [10, 20, 50, 100] },
    proxyConfig: {
      ajax: {
        query: (
          { page }: { page: { currentPage: number; pageSize: number } },
          values: {
            designId?: string;
            jobId?: string;
            status?: Fs62ModelJobStatus;
            username?: string;
          } = {},
        ) =>
          listFs62ModelJobsApi({
            page: page.currentPage,
            pageSize: page.pageSize,
            username: values.username?.trim() || undefined,
            jobId: values.jobId?.trim() || undefined,
            designId: values.designId?.trim() || undefined,
            status: values.status,
            structureOnly: props.structureOnly || undefined,
          }),
      },
    },
  },
});
const open = ref(false);
const busy = ref(false);
const detail = ref<Fs62ModelJob>();
let detailRequestId = 0;

function actionLabel(row: Fs62ModelJob) {
  return props.structureOnly && row.status === 'succeeded' ? '预览' : '查看';
}

async function show(id: string) {
  const current = ++detailRequestId;
  open.value = true;
  busy.value = true;
  detail.value = undefined;
  try {
    const result = await getFs62ModelJobApi(id);
    if (current === detailRequestId) {
      detail.value = result;
    }
  } finally {
    if (current === detailRequestId) {
      busy.value = false;
    }
  }
}
</script>

<template>
  <Page auto-content-height>
    <Grid>
      <template #design="{ row }">
        <RouterLink
          v-if="$router.hasRoute('DesignDetail')"
          v-access:code="['generation.detail']"
          :to="{ name: 'DesignDetail', params: { designId: row.designId } }"
        >
          查看设计
        </RouterLink>
        {{ row.designId }}
      </template>
      <template #status="{ row }">
        <Tag :color="colors[row.status as Fs62ModelJobStatus]">
          {{ labels[row.status as Fs62ModelJobStatus] }}
        </Tag>
      </template>
      <template #action="{ row }">
        <Tooltip :title="actionLabel(row)">
          <Button
            :aria-label="actionLabel(row)"
            v-access:code="['generation.detail']"
            type="link"
            size="small"
            @click="show(row.id)"
          >
            <span class="icon-[lucide--eye]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
      </template>
    </Grid>
    <Drawer
      v-model:open="open"
      destroy-on-close
      :title="props.structureOnly ? '结构预览' : '三维模型任务'"
      width="680"
    >
      <Spin :spinning="busy">
        <Descriptions v-if="detail" bordered :column="1" size="small">
          <DescriptionsItem label="任务 ID">{{ detail.id }}</DescriptionsItem>
          <DescriptionsItem label="设计 ID">
            {{ detail.designId }}
          </DescriptionsItem>
          <DescriptionsItem label="模型类型">
            {{ detail.structureOnly ? '结构模型' : '完整模型' }}
          </DescriptionsItem>
          <DescriptionsItem label="状态">
            <Tag :color="colors[detail.status]">
              {{ labels[detail.status] }}
            </Tag>
          </DescriptionsItem>
          <DescriptionsItem label="错误">
            {{ detail.errorCode || '—' }}
            {{ detail.errorMessage || '' }}
          </DescriptionsItem>
          <DescriptionsItem label="创建时间">
            {{ formatDateTime(detail.createdAt) }}
          </DescriptionsItem>
          <DescriptionsItem label="完成时间">
            {{ detail.completedAt ? formatDateTime(detail.completedAt) : '—' }}
          </DescriptionsItem>
        </Descriptions>
        <div v-if="open && detail?.modelUrl" class="mt-4 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-sm font-medium">
              {{ detail.structureOnly ? '结构预览' : '三维模型预览' }}
            </span>
            <Button
              type="primary"
              size="small"
              :href="detail.modelUrl"
              target="_blank"
            >
              下载 GLB
            </Button>
          </div>
          <Fs62ModelViewer :src="detail.modelUrl" />
        </div>
        <div v-if="detail?.previews" class="mt-4 grid grid-cols-2 gap-3">
          <Image
            v-for="(url, view) in detail.previews"
            :key="view"
            :src="url"
            :alt="view"
          />
        </div>
      </Spin>
    </Drawer>
  </Page>
</template>
