<script setup lang="ts">
import type { VxeTableGridOptions } from '#/adapter/vxe-table';
import type {
  MatchDetail,
  MatchLlmAttempt,
  MatchRecord,
} from '#/api/core/match/records';

import { nextTick, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useAccess } from '@vben/access';
import { Page, useVbenDrawer } from '@vben/common-ui';
import { formatDateTime } from '@vben/utils';

import {
  Alert,
  Button,
  Descriptions,
  DescriptionsItem,
  Tag,
  Tooltip,
} from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  getMatchDetailApi,
  getMatchListApi,
  getMatchVisitorsApi,
} from '#/api/core/match/records';
import { getSchemeListApi, getSchemeOptionsApi } from '#/api/core/schemes';
import { getUserListApi } from '#/api/core/user-manage';

import {
  dimensionLabels,
  readDrilldown,
  reasonLabels,
  recommendedCodes,
} from '../analysis';

const { hasAccessByCodes } = useAccess();
const canDetail = hasAccessByCodes(['match-records.detail']);
const canReadUsers = hasAccessByCodes(['users.read']);
const canReadSchemes = hasAccessByCodes(['schemes.read']);
const router = useRouter();
const { filters, gap } = readDrilldown(useRoute().query);
let detailRequest = 0;
const [Drawer, drawerApi] = useVbenDrawer({
  title: '匹配记录详情',
  footer: false,
  destroyOnClose: true,
  onOpenChange(open) {
    if (!open) detailRequest++;
  },
});
const detail = ref<MatchDetail>();
const detailLoading = ref(false);
const diagnosticLabels: Record<string, string> = {
  unverifiedChecklist: '清单未核验',
  incompleteAssets: '资产不完整',
  invalidData: '基础数据或审核信息不完整',
  productSystem: '体系不符',
  height: '超过限高',
  tags: '功能条件不符',
  dimensions: '尺寸超出参考范围',
};
const optionLabels = ref<Record<string, string>>({});
const filterOptions = ref({
  users: [] as { label: string; value: string }[],
  schemes: [] as { label: string; value: string }[],
  visitors: [] as { label: string; value: string }[],
});

const [Grid, GridApi] = useVbenVxeGrid<MatchRecord>({
  formOptions: {
    schema: [
      {
        component: 'RangePicker',
        fieldName: 'range',
        label: '请求日期',
        componentProps: { valueFormat: 'YYYY-MM-DD' },
      },
      {
        component: 'Select',
        fieldName: 'visitorId',
        label: '匿名访客',
        componentProps: {
          placeholder: '请选择匿名访客',
          allowClear: true,
          showSearch: true,
          options: filterOptions.value.visitors,
        },
      },
      {
        component: 'Select',
        fieldName: 'userId',
        dependencies: { triggerFields: [], show: () => canReadUsers },
        label: '用户',
        componentProps: {
          placeholder: '请选择用户',
          allowClear: true,
          showSearch: true,
          options: filterOptions.value.users,
        },
      },
      {
        component: canReadSchemes ? 'Select' : 'Input',
        fieldName: 'schemeCode',
        label: '方案 Code',
        componentProps: {
          placeholder: '请选择方案',
          allowClear: true,
          showSearch: true,
          options: filterOptions.value.schemes,
        },
      },
      {
        component: 'Select',
        fieldName: 'status',
        dependencies: { triggerFields: [], disabled: () => Boolean(gap) },
        label: '结果状态',
        componentProps: {
          allowClear: true,
          options: [
            { label: '已命中', value: 'matched' },
            { label: '零命中', value: 'no_match' },
            { label: '待澄清', value: 'needs_clarification' },
          ],
          placeholder: '请选择结果状态',
        },
      },
      {
        component: 'Select',
        fieldName: 'mode',
        label: '匹配模式',
        componentProps: {
          allowClear: true,
          options: [
            { label: '条件匹配', value: 'filtered' },
            { label: '随机推荐', value: 'random' },
          ],
          placeholder: '请选择匹配模式',
        },
      },
    ],
  },
  gridOptions: {
    height: 'auto',
    showOverflow: 'tooltip',
    toolbarConfig: { refresh: true, custom: true, zoom: true },
    columns: [
      {
        field: 'createdAt',
        title: '时间',
        minWidth: 170,
        slots: { default: 'createdAt' },
      },
      { field: 'id', title: '匹配 ID', width: 230 },
      { field: 'visitorId', title: '匿名访客', width: 190 },
      { field: 'mode', title: '模式', width: 100, slots: { default: 'mode' } },
      {
        field: 'status',
        title: '状态',
        width: 120,
        slots: { default: 'status' },
      },
      {
        field: 'inputText',
        title: '原始需求',
        minWidth: 200,
        formatter: ({ cellValue }) =>
          canDetail ? cellValue || '未输入文字' : '无权限',
      },
      {
        field: 'matchDiagnostics',
        title: '可用候选',
        width: 100,
        slots: { default: 'candidates' },
      },
      { field: 'resultCount', title: '结果', width: 80 },
      {
        field: 'schemeCodes',
        title: '方案 Code',
        minWidth: 220,
        slots: { default: 'schemeCodes' },
      },
      {
        field: 'counts',
        title: '命中结构',
        width: 150,
        slots: { default: 'counts' },
      },
      {
        field: 'durationMs',
        title: '耗时',
        width: 90,
        slots: { default: 'durationMs' },
      },
      {
        field: 'username',
        title: '用户名/昵称',
        width: 140,
        slots: { default: 'username' },
      },
      {
        field: 'action',
        title: '操作',
        width: 80,
        fixed: 'right',
        slots: { default: 'action' },
      },
    ],
    pagerConfig: { total: 0, currentPage: 1, pageSize: 20, enabled: true },
    proxyConfig: {
      enabled: true,
      autoLoad: false,
      ajax: {
        query: async (
          { page }: { page: { currentPage: number; pageSize: number } },
          formValues: {
            range?: [string, string];
            mode?: MatchRecord['mode'];
            status?: MatchRecord['status'];
            visitorId?: string;
            userId?: string;
            schemeCode?: string;
          } = {},
        ) => {
          const result = await getMatchListApi({
            page: page.currentPage,
            pageSize: page.pageSize,
            from: formValues.range?.[0],
            to: formValues.range?.[1],
            gapDimension: gap?.dimension,
            gapValue: gap?.value,
            mode: formValues.mode,
            status: gap ? 'no_match' : formValues.status,
            visitorId: formValues.visitorId?.trim() || undefined,
            userId: formValues.userId,
            schemeCode: formValues.schemeCode,
          });
          return { items: result.data, total: result.total };
        },
      },
    },
  } satisfies VxeTableGridOptions<MatchRecord>,
});

async function loadFilterOptions() {
  const pageSize = 100;
  const [visitors, firstUsers, firstSchemes, schemeOptions] = await Promise.all(
    [
      getMatchVisitorsApi(),
      canReadUsers
        ? getUserListApi({ page: 1, pageSize })
        : { total: 0, data: [] },
      canReadSchemes
        ? getSchemeListApi({ page: 1, pageSize })
        : { total: 0, data: [] },
      canReadSchemes ? getSchemeOptionsApi() : undefined,
    ],
  );
  const userPages = Math.ceil(firstUsers.total / pageSize);
  const schemePages = Math.ceil(firstSchemes.total / pageSize);
  const [remainingUsers, remainingSchemes] = await Promise.all([
    Promise.all(
      Array.from({ length: userPages - 1 }, (_, index) =>
        getUserListApi({ page: index + 2, pageSize }),
      ),
    ),
    Promise.all(
      Array.from({ length: schemePages - 1 }, (_, index) =>
        getSchemeListApi({ page: index + 2, pageSize }),
      ),
    ),
  ]);
  filterOptions.value = {
    users: [firstUsers, ...remainingUsers]
      .flatMap((result) => result.data)
      .map((user) => ({
        label: `${user.nickname || user.username} (${user.username})`,
        value: user.id,
      })),
    schemes: [firstSchemes, ...remainingSchemes]
      .flatMap((result) => result.data)
      .map((scheme) => ({
        label: `${scheme.code} ${scheme.name}`,
        value: scheme.code,
      })),
    visitors: visitors.map((visitor) => ({
      label: `${visitor.visitorId} (${visitor.searchCount})`,
      value: visitor.visitorId,
    })),
  };
  optionLabels.value = Object.fromEntries(
    Object.values(schemeOptions ?? {})
      .flat()
      .flatMap((option) => [
        [option.id, option.label],
        [option.itemValue, option.label],
      ]),
  );
  GridApi.formApi.updateSchema([
    {
      fieldName: 'visitorId',
      componentProps: { options: filterOptions.value.visitors },
    },
    {
      fieldName: 'userId',
      componentProps: { options: filterOptions.value.users },
    },
    ...(canReadSchemes
      ? [
          {
            fieldName: 'schemeCode',
            componentProps: { options: filterOptions.value.schemes },
          },
        ]
      : []),
  ]);
}

onMounted(async () => {
  void loadFilterOptions();
  await nextTick();
  await GridApi.formApi.setValues(filters);
  GridApi.formApi.setLatestSubmissionValues(filters);
  await GridApi.query(filters);
});

async function openDetail(id: string) {
  const current = ++detailRequest;
  drawerApi.open();
  detailLoading.value = true;
  detail.value = undefined;
  try {
    const result = await getMatchDetailApi(id);
    if (current === detailRequest) detail.value = result;
  } finally {
    if (current === detailRequest) detailLoading.value = false;
  }
}

function statusColor(status: MatchRecord['status']) {
  if (status === 'matched') return 'success';
  if (status === 'no_match') return 'error';
  return 'warning';
}

const attemptOutcomeLabels: Record<MatchLlmAttempt['outcome'], string> = {
  ok: '成功',
  timeout: '超时',
  provider_error: '供应商错误',
  invalid_json: '输出不是 JSON',
  invalid_structure: '输出结构不符',
  invalid_evidence: '证据不在原文中',
  invalid_value: '取值不合法',
  invalid_requirement: '条件互相冲突',
};

function attemptOutcome(attempt: MatchLlmAttempt): string {
  const label = attemptOutcomeLabels[attempt.outcome] ?? attempt.outcome;
  const extra = [
    attempt.httpStatus ? `HTTP ${attempt.httpStatus}` : '',
    attempt.field ? (requirementLabels[attempt.field] ?? attempt.field) : '',
  ].filter(Boolean);
  return extra.length > 0 ? `${label}（${extra.join('，')}）` : label;
}

const requirementLabels: Record<string, string> = {
  lengthMm: '长度 (mm)',
  widthMm: '宽度 (mm)',
  maxHeightMm: '最大高度 (mm)',
  areaM2: '面积 (m²)',
  openingCount: '开口数',
  productSystemId: '产品系统',
  styleIds: '风格',
  industryIds: '行业',
  budgetTierId: '预算档位',
  zoneIds: '功能区域',
  featureIds: '功能特征',
  keywords: '关键词',
  requiredZoneIds: '必选区域',
  requiredFeatureIds: '必选特征',
  excludedZoneIds: '排除区域',
  excludedFeatureIds: '排除特征',
};

function requirementValue(value: unknown): string {
  if (Array.isArray(value))
    return value.length > 0
      ? value.map((v) => requirementOptionLabel(v)).join('、')
      : '不限';
  if (value === null || value === undefined || value === '') return '不限';
  if (typeof value === 'object') return JSON.stringify(value);
  return requirementOptionLabel(value);
}

function requirementOptionLabel(value: unknown): string {
  const stringValue = String(value);
  return optionLabels.value[stringValue] ?? stringValue;
}
</script>

<template>
  <Page auto-content-height>
    <Alert
      v-if="gap"
      type="info"
      class="mb-2"
      :message="`零命中分析 · ${dimensionLabels[gap.dimension]} · ${gap.label}`"
    >
      <template #action>
        <Button size="small" @click="router.push({ name: 'MatchRecords' })">
          清除分析条件
        </Button>
      </template>
    </Alert>
    <Grid>
      <template #candidates="{ row }">
        {{ row.matchDiagnostics?.ready ?? '未知' }}
      </template>
      <template #createdAt="{ row }">
        {{ formatDateTime(row.createdAt) }}
      </template>
      <template #mode="{ row }">
        {{ row.mode === 'random' ? '随机推荐' : '条件匹配' }}
      </template>
      <template #status="{ row }">
        <Tag :color="statusColor(row.status)">
          {{
            row.status === 'matched'
              ? '已命中'
              : row.status === 'no_match'
                ? '零命中'
                : '待澄清'
          }}
        </Tag>
      </template>
      <template #counts="{ row }">
        直 {{ row.directCount }} / 参 {{ row.referenceCount }} / 随
        {{ row.randomCount }}
      </template>
      <template #schemeCodes="{ row }">
        {{ row.schemeCodes?.join('、') || '—' }}
      </template>
      <template #durationMs="{ row }">{{ row.durationMs }} ms</template>
      <template #username="{ row }">
        {{ row.username || (row.loggedIn ? '已登录' : '匿名') }}
      </template>
      <template #action="{ row }">
        <Tooltip title="查看详情">
          <Button
            type="link"
            size="small"
            aria-label="查看匹配详情"
            v-access:code="['match-records.detail']"
            @click="openDetail(row.id)"
          >
            <span class="icon-[lucide--eye]"></span>
          </Button>
        </Tooltip>
      </template>
    </Grid>

    <Drawer class="w-[720px] max-w-full">
      <div v-if="detailLoading" class="py-8 text-center">正在加载匹配详情…</div>
      <Descriptions v-else-if="detail" bordered :column="1" size="small">
        <DescriptionsItem label="匹配 ID">{{ detail.id }}</DescriptionsItem>
        <DescriptionsItem label="attemptId">
          {{ detail.attemptId }}
        </DescriptionsItem>
        <DescriptionsItem label="parseId">
          {{ detail.parseId || '—' }}
        </DescriptionsItem>
        <DescriptionsItem label="visitorId">
          {{ detail.visitorId }}
        </DescriptionsItem>
        <DescriptionsItem label="模式与结果">
          {{ detail.mode === 'random' ? '随机推荐' : '条件匹配' }} ·
          {{
            detail.status === 'matched'
              ? '已命中'
              : detail.status === 'no_match'
                ? '零命中'
                : '待澄清'
          }}
        </DescriptionsItem>
        <DescriptionsItem label="最终推荐">
          {{ recommendedCodes(detail.resultSnapshot) || '无' }}（{{
            detail.resultCount
          }}
          套）
        </DescriptionsItem>
        <DescriptionsItem label="原始需求">
          <span class="whitespace-pre-wrap break-words">{{
            detail.inputText || '未输入文字'
          }}</span>
        </DescriptionsItem>
        <DescriptionsItem label="筛选条件">
          <div class="grid grid-cols-[120px_minmax(0,1fr)] gap-x-3 gap-y-1">
            <template
              v-for="(value, key) in detail.finalRequirement"
              :key="key"
            >
              <span class="text-gray-500">{{
                requirementLabels[String(key)] || key
              }}</span>
              <span class="break-words">{{ requirementValue(value) }}</span>
            </template>
          </div>
        </DescriptionsItem>
        <DescriptionsItem label="版本">
          规则 {{ detail.rulesVersion }} / 字典
          {{ detail.dictionaryVersion }}
        </DescriptionsItem>
        <DescriptionsItem label="解析">
          {{ detail.parser || '—' }}{{ detail.parseDegraded ? '（降级）' : '' }}
        </DescriptionsItem>
        <DescriptionsItem label="模型调用">
          <div v-if="detail.llmAttempts?.length" class="space-y-1">
            <div
              v-for="(attempt, index) in detail.llmAttempts"
              :key="index"
              class="flex flex-wrap items-center gap-x-2"
            >
              <span>{{ attempt.model }} 第 {{ attempt.attempt }} 次</span>
              <Tag :color="attempt.outcome === 'ok' ? 'success' : 'error'">
                {{ attemptOutcome(attempt) }}
              </Tag>
              <span class="text-gray-500">{{ attempt.durationMs }} ms</span>
            </div>
          </div>
          <span v-else>未调用模型</span>
        </DescriptionsItem>
        <DescriptionsItem label="需求词">
          {{ detail.demandTerms.join('、') || '—' }}
        </DescriptionsItem>
        <DescriptionsItem
          v-if="detail.status === 'no_match'"
          label="零命中原因"
        >
          {{
            detail.matchDiagnostics?.gapReasons
              ?.map((key) => reasonLabels[key] ?? key)
              .join('、') || '未知'
          }}
          <div v-if="detail.zeroMatchReasons.length">
            {{ detail.zeroMatchReasons.join('；') }}
          </div>
        </DescriptionsItem>
        <DescriptionsItem label="匹配诊断">
          <div v-if="detail.matchDiagnostics?.exclusions" class="space-y-1">
            <div>
              已发布且审核有效
              {{ detail.matchDiagnostics.reviewedPublished }} 套；可用
              {{ detail.matchDiagnostics.ready }} 套
            </div>
            <div>
              标签失效 {{ detail.matchDiagnostics.invalidTags ?? '未知' }} 套 ·
              资源变更 {{ detail.matchDiagnostics.changedAssets ?? '未知' }} 套
            </div>
            <div v-for="(label, key) in diagnosticLabels" :key="key">
              {{ label }}：{{
                detail.matchDiagnostics.exclusions[
                  key as keyof typeof detail.matchDiagnostics.exclusions
                ] ?? '未知'
              }}
              套
            </div>
            <div class="text-gray-500">
              各原因独立计数，可能重叠；条件筛选仅统计可用方案。
            </div>
          </div>
          <span v-else>未知（未记录诊断）</span>
        </DescriptionsItem>
        <DescriptionsItem label="返回方案快照">
          <pre class="whitespace-pre-wrap break-words">{{
            JSON.stringify(detail.resultSnapshot, null, 2)
          }}</pre>
        </DescriptionsItem>
      </Descriptions>
    </Drawer>
  </Page>
</template>
