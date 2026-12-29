<script lang="ts" setup>
import type { AnalysisOverviewItem } from '@vben/common-ui';
import type { TabOption } from '@vben/types';

import type {
  AnalyticsFunnelKey,
  AnalyticsGenerationStatus,
  AnalyticsMetricKey,
  AnalyticsRangeDays,
  DashboardAnalytics,
} from '#/api/core/dashboard';

import { computed, onMounted, ref } from 'vue';

import {
  AnalysisChartCard,
  AnalysisChartsTabs,
  AnalysisOverview,
} from '@vben/common-ui';
import {
  SvgBellIcon,
  SvgCakeIcon,
  SvgCardIcon,
  SvgDownloadIcon,
} from '@vben/icons';
import { formatDateTime } from '@vben/utils';

import {
  Alert,
  Button,
  Card,
  Empty,
  Segmented,
  Spin,
  Table,
} from 'ant-design-vue';

import { getDashboardAnalyticsApi } from '#/api/core/dashboard';
import { statusLabels } from '#/api/core/projects';

import AnalyticsDistribution from './analytics-distribution.vue';
import AnalyticsFunnel from './analytics-funnel.vue';
import AnalyticsMonthlyProjects from './analytics-monthly-projects.vue';
import AnalyticsTrends from './analytics-trends.vue';

const metricMeta: Record<
  AnalyticsMetricKey,
  { icon: AnalysisOverviewItem['icon']; label: string; total: string }
> = {
  users: { icon: SvgCardIcon, label: '新增用户', total: '累计用户' },
  searches: { icon: SvgCakeIcon, label: '方案匹配', total: '累计匹配' },
  generations: {
    icon: SvgDownloadIcon,
    label: '方案生成任务',
    total: '累计方案生成任务',
  },
  projects: { icon: SvgBellIcon, label: '新增项目', total: '累计项目' },
};
const funnelLabels: Record<AnalyticsFunnelKey, string> = {
  visitors: '匹配访客',
  matchedVisitors: '匹配到方案',
  generationUsers: '方案生成用户',
  inquiryCustomers: '询价客户',
  wonCustomers: '其中已成交客户',
};
const generationStatusLabels: Record<AnalyticsGenerationStatus, string> = {
  succeeded: '成功',
  partially_succeeded: '部分成功',
  failed: '失败',
  processing: '进行中',
};
const sourceLabels = {
  matched: '匹配推荐询价',
  direct: '直接询价',
  unknown: '历史或无法核验的询价',
  design_quote: '自主设计询价',
  custom_request: '定制需求',
};
const sourceColumns = [
  { title: '来源', dataIndex: 'label' },
  { title: '新增项目', dataIndex: 'created' },
  { title: '其中未认领', dataIndex: 'unclaimed' },
  { title: '目前已成交', dataIndex: 'won' },
];
const sourceRows = computed(() =>
  analytics.value?.projectOrigins?.map((row) => ({
    ...row,
    label: sourceLabels[row.source],
  })),
);
const rangeOptions = [
  { label: '近 7 天', value: 7 },
  { label: '近 30 天', value: 30 },
  { label: '近 90 天', value: 90 },
];

const days = ref<AnalyticsRangeDays>(30);
const analytics = ref<DashboardAnalytics>();
const loading = ref(false);
const failed = ref(false);

const rangeLabel = computed(() => `近 ${days.value} 天`);
const overviewItems = computed<AnalysisOverviewItem[]>(() =>
  (analytics.value?.overview ?? []).map((item) => ({
    icon: metricMeta[item.key].icon,
    title: `${metricMeta[item.key].label}（${rangeLabel.value}）`,
    totalTitle: metricMeta[item.key].total,
    totalValue: item.total,
    value: item.value,
  })),
);
const trendSeries = computed(() =>
  (analytics.value?.trend ?? []).map((item) => ({
    data: item.data,
    name: metricMeta[item.key].label,
  })),
);
const chartTabs = computed<TabOption[]>(() => [
  ...(trendSeries.value.length > 0
    ? [{ label: '业务趋势', value: 'trends' }]
    : []),
  ...(analytics.value?.monthlyProjects
    ? [{ label: '月度项目', value: 'monthly' }]
    : []),
]);
const funnelStages = computed(() =>
  (analytics.value?.funnel ?? []).map((item) => ({
    name: funnelLabels[item.key],
    value: item.value,
  })),
);
const projectStatusData = computed(() =>
  analytics.value?.projectStatuses?.map((item) => ({
    name: statusLabels[item.key],
    value: item.value,
  })),
);
const generationStatusData = computed(() =>
  analytics.value?.generationStatuses?.map((item) => ({
    name: generationStatusLabels[item.key],
    value: item.value,
  })),
);
const hasAnyData = computed(
  () =>
    overviewItems.value.length > 0 ||
    funnelStages.value.length > 0 ||
    chartTabs.value.length > 0,
);

async function load() {
  loading.value = true;
  failed.value = false;
  try {
    analytics.value = await getDashboardAnalyticsApi(days.value);
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="p-5">
    <div class="mb-5 flex flex-wrap items-center justify-between gap-3">
      <Segmented
        v-model:value="days"
        :disabled="loading"
        :options="rangeOptions"
        @change="load"
      />
      <span v-if="analytics" class="text-muted-foreground text-sm">
        统计时间 {{ formatDateTime(analytics.generatedAt) }}（北京时间按自然日）
      </span>
    </div>

    <Alert
      v-if="failed"
      type="error"
      show-icon
      message="分析数据加载失败"
      class="mb-5"
    >
      <template #action>
        <Button size="small" @click="load">重试</Button>
      </template>
    </Alert>

    <Spin :spinning="loading">
      <Empty
        v-if="analytics && !hasAnyData"
        description="当前账号没有可查看的业务模块统计，请联系管理员分配用户、匹配统计、生成任务或项目管理的查看权限。"
      />
      <template v-else-if="analytics">
        <AnalysisOverview
          v-if="overviewItems.length > 0"
          :items="overviewItems"
        />
        <AnalysisChartsTabs
          v-if="chartTabs.length > 0"
          :key="chartTabs.map((tab) => tab.value).join()"
          :tabs="chartTabs"
          class="mt-5"
        >
          <template #trends>
            <AnalyticsTrends :dates="analytics.dates" :series="trendSeries" />
          </template>
          <template #monthly>
            <AnalyticsMonthlyProjects
              v-if="analytics.monthlyProjects"
              :created="analytics.monthlyProjects.created"
              :first-won="analytics.monthlyProjects.firstWon"
              :months="analytics.months"
              :won="analytics.monthlyProjects.won"
            />
          </template>
        </AnalysisChartsTabs>

        <div class="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
          <AnalysisChartCard
            v-if="funnelStages.length > 0"
            :title="`各环节人数（${rangeLabel}）`"
          >
            <AnalyticsFunnel :stages="funnelStages" />
            <p class="text-muted-foreground mb-0 text-sm">
              各环节独立去重。匹配按访客，方案生成按换主题和画稿用户，询价按窗口内新增标准及自主设计询价的已认领客户，成交取其中当前已成交的客户。
            </p>
          </AnalysisChartCard>
          <AnalysisChartCard
            v-if="projectStatusData"
            :title="`项目状态（${rangeLabel}新增）`"
          >
            <AnalyticsDistribution :data="projectStatusData" name="项目状态" />
          </AnalysisChartCard>
          <AnalysisChartCard
            v-if="generationStatusData"
            :title="`方案生成结果（${rangeLabel}）`"
          >
            <AnalyticsDistribution
              :data="generationStatusData"
              name="生成结果"
            />
          </AnalysisChartCard>
        </div>
        <Card
          v-if="sourceRows"
          :title="`项目来源与成交（${rangeLabel}新增）`"
          class="mt-5"
        >
          <Table
            :columns="sourceColumns"
            :data-source="sourceRows"
            row-key="source"
            size="small"
            :pagination="false"
            :scroll="{ x: 530 }"
          />
          <p class="text-muted-foreground mb-0 mt-3 text-sm">
            匹配推荐仅计推荐后 168
            小时内、身份与方案核验通过的标准询价。直接询价未携带匹配来源。按项目去重，未认领项目计入新增项目。
          </p>
        </Card>
      </template>
    </Spin>
  </div>
</template>
