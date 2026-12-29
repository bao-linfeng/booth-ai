<script setup lang="ts">
import type {
  DesignModelJob,
  DesignModelJobStatus,
  DesignModelType,
} from '#/api/core/design/model-jobs';

import { ref } from 'vue';

import { Page, useVbenDrawer } from '@vben/common-ui';
import { formatDateTime } from '@vben/utils';

import {
  Button,
  Descriptions,
  DescriptionsItem,
  Image,
  Spin,
  Tag,
  Tooltip,
} from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  getDesignModelJobApi,
  listDesignModelJobsApi,
} from '#/api/core/design/model-jobs';

import DesignModelViewer from './components/DesignModelViewer.vue';

const props = withDefaults(defineProps<{ modelType?: DesignModelType }>(), {
  modelType: 'full',
});
const viewNames: Record<string, string> = {
  front: '正面',
  left: '左侧',
  right: '右侧',
};

const labels: Record<DesignModelJobStatus, string> = {
  pending: '待处理',
  queued: '排队中',
  running: '生成中',
  succeeded: '成功',
  failed: '失败',
};
const colors: Record<DesignModelJobStatus, string> = {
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
const [Grid] = useVbenVxeGrid<DesignModelJob>({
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
        fieldName: 'modelJobId',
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
            modelJobId?: string;
            status?: DesignModelJobStatus;
            username?: string;
          } = {},
        ) =>
          listDesignModelJobsApi({
            page: page.currentPage,
            pageSize: page.pageSize,
            username: values.username?.trim() || undefined,
            modelJobId: values.modelJobId?.trim() || undefined,
            designId: values.designId?.trim() || undefined,
            status: values.status,
            modelType: props.modelType,
          }),
      },
    },
  },
});
const busy = ref(false);
const detail = ref<DesignModelJob>();
let detailRequestId = 0;
const [Drawer, drawerApi] = useVbenDrawer({
  footer: false,
  destroyOnClose: true,
  onOpenChange(open) {
    if (!open) {
      detailRequestId++;
      detail.value = undefined;
    }
  },
});

function actionLabel(row: DesignModelJob) {
  return row.status === 'succeeded' ? '预览' : '查看';
}

async function show(id: string) {
  const current = ++detailRequestId;
  drawerApi.open();
  busy.value = true;
  detail.value = undefined;
  try {
    const result = await getDesignModelJobApi(id);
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
          v-access:code="['design-records.detail']"
          :to="{ name: 'DesignDetail', params: { designId: row.designId } }"
        >
          查看设计
        </RouterLink>
        {{ row.designId }}
      </template>
      <template #status="{ row }">
        <Tag :color="colors[row.status as DesignModelJobStatus]">
          {{ labels[row.status as DesignModelJobStatus] }}
        </Tag>
      </template>
      <template #action="{ row }">
        <Tooltip :title="actionLabel(row)">
          <Button
            :aria-label="actionLabel(row)"
            v-access:code="['design-model-jobs.detail']"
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
      class="w-[680px] max-w-full"
      :title="props.modelType === 'structure' ? '结构预览' : '三维模型'"
    >
      <Spin :spinning="busy">
        <Descriptions v-if="detail" bordered :column="1" size="small">
          <DescriptionsItem label="任务 ID">{{ detail.id }}</DescriptionsItem>
          <DescriptionsItem label="设计 ID">
            {{ detail.designId }}
          </DescriptionsItem>
          <DescriptionsItem label="模型类型">
            {{ detail.modelType === 'structure' ? '结构模型' : '完整模型' }}
          </DescriptionsItem>
          <DescriptionsItem label="渲染资源版本">
            <template v-if="detail.resourceVersion">
              <code class="mr-2" :title="detail.resourceVersion">
                {{ detail.resourceVersion.slice(0, 12) }}
              </code>
              <Tag :color="detail.resourcesChanged ? 'orange' : 'green'">
                {{ detail.resourcesChanged ? '资源已更新' : '当前版本' }}
              </Tag>
            </template>
            <span v-else>历史任务未记录</span>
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
        <div v-if="detail?.modelUrl" class="mt-4 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-sm font-medium">
              {{
                detail.modelType === 'structure' ? '结构预览' : '三维模型预览'
              }}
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
          <DesignModelViewer
            :src="detail.modelUrl"
            :show-artwork="props.modelType === 'full'"
          />
        </div>
        <div
          v-if="
            props.modelType === 'full' &&
            detail?.previews &&
            Object.keys(detail.previews).length
          "
          class="mt-4 space-y-2"
        >
          <h3 class="text-sm font-medium">渲染效果图</h3>
          <div class="grid grid-cols-2 gap-3">
            <figure v-for="(url, view) in detail.previews" :key="view">
              <Image :src="url" :alt="viewNames[view] ?? view" />
              <figcaption class="text-muted-foreground text-center text-xs">
                {{ viewNames[view] ?? view }}
              </figcaption>
            </figure>
          </div>
        </div>
      </Spin>
    </Drawer>
  </Page>
</template>
