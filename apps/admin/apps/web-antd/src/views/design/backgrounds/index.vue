<script setup lang="ts">
import type {
  BackgroundJobDetail,
  BackgroundJobStatus,
  ListBackgroundJobsAdminQuery,
} from '#/api/core/design/background-jobs';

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
  getBackgroundJobAdminApi,
  listBackgroundJobsAdminApi,
} from '#/api/core/design/background-jobs';
import { useLinkedCreditJob } from '#/views/users/credits/credit-jobs';

const statusLabels: Record<BackgroundJobStatus, string> = {
  pending: '排队中',
  queued: '已入队',
  running: '执行中',
  settling: '结算中',
  succeeded: '成功',
  partially_succeeded: '部分成功',
  failed: '失败',
};

const statusColors: Record<BackgroundJobStatus, string> = {
  pending: 'default',
  queued: 'blue',
  running: 'processing',
  settling: 'orange',
  succeeded: 'success',
  partially_succeeded: 'gold',
  failed: 'error',
};

const deliveryLabels: Record<string, string> = {
  pending: '等待中',
  incomplete: '不完整',
  ready: '可交付',
};

const deliveryColors: Record<string, string> = {
  pending: 'default',
  incomplete: 'orange',
  ready: 'green',
};

const directionLabels: Record<string, string> = {
  front: '正面',
  back: '背面',
  left: '左侧',
  right: '右侧',
};

const statuses = Object.entries(statusLabels).map(([value, label]) => ({
  value,
  label,
}));

type FormValues = {
  status?: BackgroundJobStatus;
};

const [Grid] = useVbenVxeGrid({
  formOptions: {
    schema: [
      {
        component: 'Select',
        fieldName: 'status',
        label: '状态',
        componentProps: { options: statuses, allowClear: true },
      },
    ],
  },
  gridOptions: {
    height: 'auto',
    showOverflow: 'tooltip',
    toolbarConfig: { refresh: true, zoom: true, custom: true },
    columns: [
      {
        field: 'jobId',
        title: '任务 ID',
        width: 120,
        slots: { default: 'jobId' },
      },
      {
        field: 'userEmail',
        title: '用户',
        minWidth: 160,
        slots: { default: 'userEmail' },
      },
      {
        field: 'status',
        title: '状态',
        width: 110,
        slots: { default: 'status' },
      },
      {
        field: 'deliveryStatus',
        title: '交付',
        width: 90,
        slots: { default: 'deliveryStatus' },
      },
      { field: 'unitCredits', title: '积分单价', width: 100 },
      {
        field: 'createdAt',
        title: '创建时间',
        width: 170,
        formatter: ({ cellValue }: { cellValue: string }) =>
          formatDateTime(cellValue),
      },
      {
        field: 'completedAt',
        title: '完成时间',
        width: 170,
        formatter: ({ cellValue }: { cellValue: null | string }) =>
          cellValue ? formatDateTime(cellValue) : '-',
      },
      {
        field: 'action',
        title: '操作',
        width: 160,
        fixed: 'right',
        slots: { default: 'action' },
      },
    ],
    pagerConfig: { total: 0, currentPage: 1, pageSize: 20 },
    proxyConfig: {
      enabled: true,
      autoLoad: true,
      ajax: {
        query: async (
          { page }: { page: { currentPage: number; pageSize: number } },
          formValues: FormValues = {},
        ) => {
          const query: ListBackgroundJobsAdminQuery = {
            page: page.currentPage,
            pageSize: page.pageSize,
            status: formValues.status || undefined,
          };
          return listBackgroundJobsAdminApi(query);
        },
      },
    },
  },
});

const drawerLoading = ref(false);
const detail = ref<BackgroundJobDetail | null>(null);

let detailRequestId = 0;
const [Drawer, drawerApi] = useVbenDrawer({
  footer: false,
  destroyOnClose: true,
  onOpenChange(open) {
    if (!open) {
      detailRequestId++;
      detail.value = null;
    }
  },
});
async function handleView(jobId: string) {
  detail.value = null;
  const current = ++detailRequestId;
  drawerApi.open();
  drawerLoading.value = true;
  try {
    const result = await getBackgroundJobAdminApi(jobId);
    if (current === detailRequestId) detail.value = result;
  } finally {
    if (current === detailRequestId) drawerLoading.value = false;
  }
}

useLinkedCreditJob('DesignBackgrounds', handleView);

function directionStatusColor(status: string) {
  if (status === 'succeeded') return 'success';
  if (status === 'failed') return 'error';
  if (status === 'running') return 'processing';
  return 'default';
}
</script>

<template>
  <Page auto-content-height>
    <Grid>
      <template #jobId="{ row }">
        <Tooltip :title="row.jobId">
          <span class="font-mono text-xs">{{ row.jobId.slice(0, 8) }}…</span>
        </Tooltip>
      </template>
      <template #userEmail="{ row }">
        <span v-if="row.userEmail">{{ row.userEmail }}</span>
        <Tooltip v-else :title="row.userId">
          <span class="text-muted-foreground font-mono text-xs">{{ row.userId.slice(0, 8) }}…</span>
        </Tooltip>
      </template>
      <template #status="{ row }">
        <Tag :color="statusColors[row.status as BackgroundJobStatus]">
          {{ statusLabels[row.status as BackgroundJobStatus] ?? row.status }}
        </Tag>
      </template>
      <template #deliveryStatus="{ row }">
        <Tag :color="deliveryColors[row.deliveryStatus] ?? 'default'">
          {{ deliveryLabels[row.deliveryStatus] ?? row.deliveryStatus }}
        </Tag>
      </template>
      <template #action="{ row }">
        <RouterLink
          v-if="$router.hasRoute('DesignRecords')"
          v-slot="{ href, navigate }"
          custom
          :to="{ name: 'DesignRecords', query: { backgroundJobId: row.jobId } }"
        >
          <Tooltip title="关联设计">
            <Button
              aria-label="关联设计"
              v-access:code="['design-records.read']"
              type="link"
              size="small"
              :href="href"
              @click="navigate"
            >
              <span class="icon-[lucide--link-2]" aria-hidden="true"></span>
            </Button>
          </Tooltip>
        </RouterLink>
        <Tooltip title="查看">
          <Button
            aria-label="查看"
            v-access:code="['design-backgrounds.detail']"
            type="link"
            size="small"
            @click="handleView(row.jobId)"
          >
            <span class="icon-[lucide--eye]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
      </template>
    </Grid>

    <Drawer class="w-[680px] max-w-full" title="背景图任务详情">
      <Spin :spinning="drawerLoading">
        <template v-if="detail">
          <Descriptions bordered :column="2" size="small">
            <DescriptionsItem label="任务 ID" :span="2">
              <span class="font-mono text-xs">{{ detail.jobId }}</span>
            </DescriptionsItem>
            <DescriptionsItem label="用户">
              {{ detail.userEmail ?? detail.userId }}
            </DescriptionsItem>
            <DescriptionsItem label="状态">
              <Tag :color="statusColors[detail.status]">
                {{ statusLabels[detail.status] }}
              </Tag>
            </DescriptionsItem>
            <DescriptionsItem label="交付状态">
              <Tag :color="deliveryColors[detail.deliveryStatus] ?? 'default'">
                {{
                  deliveryLabels[detail.deliveryStatus] ?? detail.deliveryStatus
                }}
              </Tag>
            </DescriptionsItem>
            <DescriptionsItem label="积分单价">
              {{ detail.unitCredits ?? '-' }}
            </DescriptionsItem>
            <DescriptionsItem label="创建时间">
              {{ formatDateTime(detail.createdAt) }}
            </DescriptionsItem>
            <DescriptionsItem label="完成时间">
              {{
                detail.completedAt ? formatDateTime(detail.completedAt) : '-'
              }}
            </DescriptionsItem>
            <DescriptionsItem v-if="detail.prompt" label="画面描述" :span="2">
              <span style="white-space: pre-wrap">{{ detail.prompt }}</span>
            </DescriptionsItem>
          </Descriptions>

          <div v-if="detail.referencePreviewUrl" class="mt-4">
            <p class="mb-2 text-sm font-medium">参考图</p>
            <Image :src="detail.referencePreviewUrl" :width="200" />
          </div>

          <div class="mt-4">
            <p class="mb-2 text-sm font-medium">各方向结果</p>
            <div class="grid grid-cols-2 gap-3">
              <div
                v-for="dir in detail.directions"
                :key="dir.direction"
                class="rounded border p-2"
              >
                <div class="mb-1 flex items-center justify-between">
                  <span class="text-sm font-medium">{{
                    directionLabels[dir.direction] ?? dir.direction
                  }}</span>
                  <Tag :color="directionStatusColor(dir.status)" class="ml-1">
                    {{
                      statusLabels[dir.status as BackgroundJobStatus] ??
                      dir.status
                    }}
                  </Tag>
                </div>
                <div v-if="dir.previewUrl">
                  <Image
                    :src="dir.previewUrl"
                    :width="260"
                    style="max-width: 100%"
                  />
                  <p class="mt-1 text-xs text-gray-500">
                    {{ dir.width }}×{{ dir.height }} · {{ dir.filename }}
                  </p>
                </div>
                <div v-else-if="dir.reason" class="text-xs text-orange-500">
                  {{ dir.reason }}
                </div>
                <div v-else class="text-xs text-gray-400">暂无图片</div>
              </div>
            </div>
          </div>
        </template>
      </Spin>
    </Drawer>
  </Page>
</template>
