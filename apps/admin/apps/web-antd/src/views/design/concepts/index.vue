<script setup lang="ts">
import type {
  DesignConceptJob,
  DesignConceptJobDetail,
  DesignConceptJobStatus,
} from '#/api/core/design/concept-jobs';

import { computed, ref } from 'vue';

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
  getDesignConceptJobDetailApi,
  listDesignConceptJobsApi,
} from '#/api/core/design/concept-jobs';
import { useLinkedCreditJob } from '#/views/users/credits/credit-jobs';

const statusLabels: Record<DesignConceptJobStatus, string> = {
  pending: '排队中',
  queued: '已入队',
  running: '执行中',
  settling: '结算中',
  succeeded: '成功',
  partially_succeeded: '部分成功',
  failed: '失败',
};

const statusColors: Record<DesignConceptJobStatus, string> = {
  pending: 'default',
  queued: 'blue',
  running: 'processing',
  settling: 'orange',
  succeeded: 'success',
  partially_succeeded: 'gold',
  failed: 'error',
};

const statuses = Object.entries(statusLabels).map(([value, label]) => ({
  value,
  label,
}));

const yesNoOptions = [
  { label: '有', value: 'true' },
  { label: '无', value: 'false' },
];

type FormValues = {
  status?: DesignConceptJobStatus;
  username?: string;
  hasDescription?: string;
  hasReference?: string;
  areaMin?: number;
  areaMax?: number;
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
      {
        component: 'Input',
        fieldName: 'username',
        label: '用户名',
        componentProps: { allowClear: true, placeholder: '用户名' },
      },
      {
        component: 'Select',
        fieldName: 'hasDescription',
        label: '文字需求',
        componentProps: { options: yesNoOptions, allowClear: true },
      },
      {
        component: 'Select',
        fieldName: 'hasReference',
        label: '参考图',
        componentProps: { options: yesNoOptions, allowClear: true },
      },
      {
        component: 'InputNumber',
        fieldName: 'areaMin',
        label: '面积最小',
        componentProps: { min: 0, placeholder: '最小', addonAfter: 'm²' },
      },
      {
        component: 'InputNumber',
        fieldName: 'areaMax',
        label: '面积最大',
        componentProps: { min: 0, placeholder: '最大', addonAfter: 'm²' },
      },
    ],
  },
  gridOptions: {
    height: 'auto',
    showOverflow: 'tooltip',
    toolbarConfig: { refresh: true },
    columns: [
      {
        field: 'jobId',
        title: '任务 ID',
        minWidth: 120,
        slots: { default: 'jobId' },
      },
      {
        field: 'username',
        title: '用户名',
        minWidth: 130,
        slots: { default: 'username' },
      },
      {
        field: 'area',
        title: '面积',
        minWidth: 90,
        slots: { default: 'area' },
      },
      {
        field: 'height',
        title: '限高',
        minWidth: 80,
        slots: { default: 'height' },
      },
      {
        field: 'charge',
        title: '图片/单价',
        minWidth: 130,
        slots: { default: 'charge' },
      },
      {
        field: 'creditIssue',
        title: '积分对账',
        minWidth: 100,
        slots: { default: 'creditIssue' },
      },
      {
        field: 'status',
        title: '状态',
        minWidth: 110,
        slots: { default: 'status' },
      },
      {
        field: 'createdAt',
        title: '创建时间',
        minWidth: 160,
        slots: { default: 'createdAt' },
      },
      {
        field: 'action',
        title: '操作',
        width: 160,
        fixed: 'right',
        slots: { default: 'action' },
      },
    ],
    pagerConfig: { enabled: true, pageSize: 20 },
    proxyConfig: {
      enabled: true,
      autoLoad: true,
      ajax: {
        query: async (_params: unknown, formValues: FormValues = {}) => {
          const all = await listDesignConceptJobsApi({ limit: 100 });
          const items = all.filter((job) => {
            if (formValues.status && job.status !== formValues.status)
              return false;
            if (
              formValues.username?.trim() &&
              !(job.username ?? '')
                .toLowerCase()
                .includes(formValues.username.trim().toLowerCase())
            )
              return false;
            if (
              formValues.hasDescription !== undefined &&
              String(job.input.hasDescription) !== formValues.hasDescription
            )
              return false;
            if (
              formValues.hasReference !== undefined &&
              String(job.input.hasReference) !== formValues.hasReference
            )
              return false;
            if (
              formValues.areaMin !== undefined &&
              job.input.area < formValues.areaMin
            )
              return false;
            if (
              formValues.areaMax !== undefined &&
              job.input.area > formValues.areaMax
            )
              return false;
            return true;
          });
          return { items, total: items.length };
        },
      },
    },
  },
});

const summary = ref<DesignConceptJob>();
const fullDetail = ref<DesignConceptJobDetail>();
const detail = computed(() => summary.value ?? fullDetail.value);
const detailLoading = ref(false);

let detailRequestId = 0;
const [Drawer, drawerApi] = useVbenDrawer({
  footer: false,
  destroyOnClose: true,
  onOpenChange(open) {
    if (!open) {
      detailRequestId++;
      summary.value = undefined;
      fullDetail.value = undefined;
    }
  },
});
async function openDetail(jobId: string, job?: DesignConceptJob) {
  summary.value = job;
  fullDetail.value = undefined;
  const current = ++detailRequestId;
  drawerApi.open();
  detailLoading.value = true;
  try {
    const result = await getDesignConceptJobDetailApi(jobId);
    if (current === detailRequestId) fullDetail.value = result;
  } finally {
    if (current === detailRequestId) detailLoading.value = false;
  }
}

// 历史流水可能不在最近 100 条列表中，按 ID 直接查询，列表专属字段只在有摘要时展示。
useLinkedCreditJob('DesignConcepts', openDetail);
</script>

<template>
  <Page auto-content-height>
    <Grid>
      <template #jobId="{ row }">
        <Tooltip :title="(row as DesignConceptJob).jobId">
          {{ (row as DesignConceptJob).jobId.substring(0, 8) }}
        </Tooltip>
      </template>
      <template #username="{ row }">
        <Tooltip :title="(row as DesignConceptJob).userId">
          {{
            (row as DesignConceptJob).nickname ??
            (row as DesignConceptJob).username ??
            (row as DesignConceptJob).userId.substring(0, 8)
          }}
        </Tooltip>
      </template>
      <template #area="{ row }">
        {{ (row as DesignConceptJob).input.area }} m²
      </template>
      <template #height="{ row }">
        {{ (row as DesignConceptJob).input.height }} m
      </template>
      <template #charge="{ row }">
        {{ (row as DesignConceptJob).usableCount }}/{{
          (row as DesignConceptJob).requestedCount
        }}
        · {{ (row as DesignConceptJob).unitCredits ?? '—' }} 积分/张
      </template>
      <template #creditIssue="{ row }">
        <Tag v-if="(row as DesignConceptJob).creditIssue" color="red">异常</Tag>
        <Tag v-else color="success">正常</Tag>
      </template>
      <template #status="{ row }">
        <Tag
          :color="
            statusColors[
              (row as DesignConceptJob).status as DesignConceptJobStatus
            ] ?? 'default'
          "
        >
          {{
            statusLabels[
              (row as DesignConceptJob).status as DesignConceptJobStatus
            ] ?? (row as DesignConceptJob).status
          }}
        </Tag>
      </template>
      <template #createdAt="{ row }">
        {{ formatDateTime((row as DesignConceptJob).createdAt) }}
      </template>
      <template #action="{ row }">
        <RouterLink
          v-if="$router.hasRoute('DesignRecords')"
          v-slot="{ href, navigate }"
          custom
          :to="{ name: 'DesignRecords', query: { conceptJobId: row.jobId } }"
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
            v-access:code="['design-concepts.detail']"
            type="link"
            size="small"
            @click="openDetail(row.jobId, row as DesignConceptJob)"
          >
            <span class="icon-[lucide--eye]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
      </template>
    </Grid>

    <Drawer class="w-[680px] max-w-full" title="概念图任务详情">
      <div v-if="detail || detailLoading">
        <!-- 生成图片 -->
        <div style="margin-bottom: 20px">
          <div
            style="margin-bottom: 8px; font-size: 13px; color: rgb(0 0 0 / 45%)"
          >
            生成图片
          </div>
          <div
            v-if="detailLoading"
            style="display: flex; justify-content: center; padding: 32px 0"
          >
            <Spin />
          </div>
          <div
            v-else-if="fullDetail && fullDetail.results.length > 0"
            style="
              display: grid;
              grid-template-columns: repeat(3, 1fr);
              gap: 8px;
            "
          >
            <div v-for="result in fullDetail.results" :key="result.index">
              <Image
                :src="result.imageUrl"
                :alt="`概念图 ${result.index + 1}`"
                style="display: block; width: 100%; border-radius: 4px"
              />
              <div
                style="
                  margin-top: 4px;
                  font-size: 12px;
                  color: rgb(0 0 0 / 45%);
                  text-align: center;
                "
              >
                概念图 {{ result.index + 1 }}
              </div>
            </div>
          </div>
          <div
            v-else
            style="
              padding: 24px 0;
              font-size: 13px;
              color: rgb(0 0 0 / 25%);
              text-align: center;
            "
          >
            暂无生成图片
          </div>
        </div>

        <!-- 任务元数据 -->
        <Descriptions
          v-if="detail"
          :column="2"
          size="small"
          :label-style="{
            paddingBottom: '12px',
            color: '#6b7280',
            paddingTop: '0',
          }"
          :content-style="{ paddingBottom: '12px', paddingTop: '0' }"
        >
          <DescriptionsItem label="任务 ID" :span="2">
            {{ detail.jobId }}
          </DescriptionsItem>
          <DescriptionsItem v-if="summary" label="用户名" :span="2">
            {{ summary.nickname ?? summary.username ?? summary.userId }}
          </DescriptionsItem>
          <DescriptionsItem label="状态">
            <Tag
              :color="
                statusColors[detail.status as DesignConceptJobStatus] ??
                'default'
              "
            >
              {{
                statusLabels[detail.status as DesignConceptJobStatus] ??
                detail.status
              }}
            </Tag>
          </DescriptionsItem>
          <DescriptionsItem v-if="summary" label="积分对账">
            <Tag v-if="summary.creditIssue" color="red">
              {{ summary.creditIssue }}
            </Tag>
            <Tag v-else color="success">正常</Tag>
          </DescriptionsItem>
          <DescriptionsItem label="展台面积">
            {{ detail.input.area }} m²
          </DescriptionsItem>
          <DescriptionsItem label="限高">
            {{ detail.input.height }} m
          </DescriptionsItem>
          <DescriptionsItem
            v-if="fullDetail?.input.width != null"
            label="正面宽"
            :span="fullDetail?.input.depth != null ? 1 : 2"
          >
            {{ fullDetail?.input.width }} m
          </DescriptionsItem>
          <DescriptionsItem
            v-if="fullDetail?.input.depth != null"
            label="进深"
            :span="fullDetail?.input.width != null ? 1 : 2"
          >
            {{ fullDetail?.input.depth }} m
          </DescriptionsItem>
          <DescriptionsItem label="文字需求" :span="2">
            {{
              fullDetail
                ? fullDetail.input.description || '—'
                : summary?.input.hasDescription
                  ? '是'
                  : '否'
            }}
          </DescriptionsItem>
          <DescriptionsItem label="有参考图">
            {{
              (summary?.input.hasReference ??
              fullDetail?.input.referenceAssetId)
                ? '是'
                : '否'
            }}
          </DescriptionsItem>
          <DescriptionsItem v-if="summary" label="请求数量">
            {{ summary.requestedCount }}
          </DescriptionsItem>
          <DescriptionsItem v-if="summary" label="成功数量">
            {{ summary.usableCount }}
          </DescriptionsItem>
          <DescriptionsItem v-if="summary" label="积分单价">
            {{ summary.unitCredits ?? '—' }}
          </DescriptionsItem>
          <DescriptionsItem label="已选概念图">
            {{ detail.selectedAssetId ? '已选择' : '未选择' }}
          </DescriptionsItem>
          <DescriptionsItem label="创建时间" :span="2">
            {{ formatDateTime(detail.createdAt) }}
          </DescriptionsItem>
        </Descriptions>
      </div>
    </Drawer>
  </Page>
</template>
