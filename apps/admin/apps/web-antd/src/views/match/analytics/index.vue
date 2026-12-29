<script setup lang="ts">
import type { EchartsUIType } from '@vben/plugins/echarts';

import type {
  MatchGroup,
  MatchRank,
  MatchStatistics,
} from '#/api/core/match/records';

import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useAccess } from '@vben/access';
import { Page, VbenCountToAnimator, VbenSelect } from '@vben/common-ui';
import {
  SvgBellIcon,
  SvgCakeIcon,
  SvgCardIcon,
  SvgDownloadIcon,
} from '@vben/icons';
import { EchartsUI, useEcharts } from '@vben/plugins/echarts';
import { formatDateTime } from '@vben/utils';

import { Button, Card, Divider, Segmented, Tag } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { localGridProxy, useVbenVxeGrid } from '#/adapter/vxe-table';
import { getMatchStatisticsApi } from '#/api/core/match/records';

import { dimensionLabels, gapQuery, hitRates, metric } from '../analysis';

const route = useRoute();
const router = useRouter();
const { hasAccessByCodes } = useAccess();
const canRecords = hasAccessByCodes(['match-records.read']);
const canProjects = hasAccessByCodes(['projects.read']);
const canSchemes = hasAccessByCodes(['schemes.read']);
const saved = window.history.state?.analysis;
const schemeCode =
  typeof route.query.schemeCode === 'string'
    ? route.query.schemeCode
    : undefined;
const tab = ref<string>(saved?.tab ?? 'ranking');
const dimension = ref<string>(saved?.dimension ?? 'size');
const gapDimension = ref<string>(saved?.gapDimension ?? 'reason');
const dimensions = Object.entries(dimensionLabels).map(([value, label]) => ({
  value,
  label,
}));
const gapOptions = dimensions.filter((item) =>
  ['openingCount', 'productSystem', 'reason', 'size', 'style'].includes(
    item.value,
  ),
);
const rankColumns = [
  ['schemeCode', '方案编号'],
  ['recommendations', '推荐次数'],
  ['trackedRecommendations', '可追踪推荐'],
  ['detailClicks', '详情点击'],
  ['clickRate', '点击率'],
  ['brandAdjustments', '品牌调整'],
  ['inquiries', '询价次数'],
  ['conversionRate', '询价转化率'],
  ...(canProjects ? [['wonRecommendations', '已成交推荐']] : []),
].map(([key, title]) => ({
  field: key,
  title,
  minWidth: key === 'schemeCode' ? 195 : 112,
  slots: { default: key === 'schemeCode' ? 'schemeCode' : 'metric' },
}));
function navigate(name: string, query: Record<string, string | undefined>) {
  window.history.replaceState(
    {
      ...window.history.state,
      analysis: {
        range: range.value ? [...range.value] : undefined,
        granularity: granularity.value,
        tab: tab.value,
        dimension: dimension.value,
        gapDimension: gapDimension.value,
      },
    },
    '',
  );
  router.push({ name, query });
}
function records(query: Record<string, string>) {
  navigate('MatchRecords', {
    from: range.value?.[0],
    to: range.value?.[1],
    schemeCode: query.gapDimension ? undefined : schemeCode,
    ...query,
  });
}
type Granularity = 'date' | 'hour';

const statistics = ref<MatchStatistics>();
type AnalysisRow = MatchGroup | MatchRank | MatchStatistics['coverage'][number];
function displayMetric(row: MatchRank, field: string) {
  const value = row[field as keyof MatchRank];
  return typeof value === 'string'
    ? value
    : metric(value, field === 'clickRate' || field === 'conversionRate');
}
const tableRows = computed<AnalysisRow[]>(() => {
  const data = statistics.value;
  if (!data) return [];
  if (tab.value === 'ranking') return data.ranking;
  return tab.value === 'gaps'
    ? data.gaps.filter((item) => item.dimension === gapDimension.value)
    : data.coverage.filter((item) => item.dimension === dimension.value);
});
const columns = computed(() => {
  if (tab.value === 'ranking') return rankColumns;
  const gaps = tab.value === 'gaps';
  return [
    {
      field: 'label',
      title: dimensionLabels[gaps ? gapDimension.value : dimension.value],
      minWidth: 160,
    },
    {
      field: 'count',
      title: gaps ? '零命中请求数' : '可匹配方案数',
      minWidth: 140,
      slots: { default: 'count' },
    },
    ...(gaps
      ? []
      : [
          {
            field: 'codes',
            title: '方案编号',
            minWidth: 320,
            slots: { default: 'codes' },
          },
        ]),
  ];
});
const [Grid, gridApi] = useVbenVxeGrid<AnalysisRow>({
  gridClass: 'p-0',
  gridOptions: {
    columns: columns.value,
    pagerConfig: { enabled: true, pageSize: 10 },
    proxyConfig: localGridProxy(() => tableRows.value),
    showOverflow: false,
  },
});
watch(columns, (value) => gridApi.setGridOptions({ columns: value }));
watch([statistics, tab, dimension, gapDimension], (_, [previous]) => {
  if (statistics.value && previous) void gridApi.reload();
});
const range = ref<[string, string] | undefined>(saved?.range);
const granularity = ref<Granularity>(saved?.granularity ?? 'date');
const trendRef = ref<EchartsUIType>();
const termRef = ref<EchartsUIType>();
const termPieRef = ref<EchartsUIType>();
const { renderEcharts: renderTrend } = useEcharts(trendRef);
const { renderEcharts: renderTerms } = useEcharts(termRef);
const { renderEcharts: renderTermPie } = useEcharts(termPieRef);

const overviewItems = computed(() => {
  const overview = statistics.value?.overview;
  const searches = overview?.searches ?? 0;
  const rates = overview && hitRates(overview);
  return [
    {
      title: '方案数',
      value: overview?.schemeCount ?? 0,
      icon: SvgCardIcon,
      tone: 'amber',
    },
    { title: '匹配请求数', value: searches, icon: SvgCakeIcon, tone: 'blue' },
    {
      title: '用户匹配请求数',
      value: overview?.loggedInSearches ?? 0,
      icon: SvgDownloadIcon,
      tone: 'green',
    },
    {
      title: '随机推荐请求',
      value: overview?.randomSearches ?? 0,
      icon: SvgCakeIcon,
      tone: 'blue',
    },
    {
      title: '有条件请求',
      value: overview?.filteredSearches ?? 0,
      icon: SvgCakeIcon,
      tone: 'blue',
    },
    {
      title: '有条件命中请求',
      value: overview?.filteredMatches ?? 0,
      icon: SvgDownloadIcon,
      tone: 'green',
    },
    {
      title: '有条件命中率',
      value: rates?.filtered ?? null,
      icon: SvgBellIcon,
      tone: 'rose',
      suffix: '%',
    },
    {
      title: '直接命中率',
      value: rates?.direct ?? null,
      icon: SvgBellIcon,
      tone: 'rose',
      suffix: '%',
    },
  ];
});

let revision = 0;
const loading = ref(false);
async function load() {
  const current = ++revision;
  loading.value = true;
  try {
    const dates = range.value;
    const data = await getMatchStatisticsApi({
      schemeCode,
      from: dates?.[0],
      to: dates?.[1],
      granularity: granularity.value,
    });
    if (current !== revision) return;
    statistics.value = data;

    renderTrend({
      color: ['#2563eb', '#16a34a', '#f97316', '#7c3aed'],
      grid: { left: 12, right: 16, top: 28, bottom: 12, containLabel: true },
      legend: {
        data: ['随机推荐请求', '有条件请求', '有条件命中', '直接命中'],
        top: 0,
      },
      tooltip: { trigger: 'axis' },
      xAxis: {
        boundaryGap: false,
        data: data.trend.map((item) => item.date),
        type: 'category',
      },
      yAxis: { type: 'value' },
      series: [
        {
          name: '随机推荐请求',
          type: 'line',
          smooth: true,
          symbol: 'none',
          data: data.trend.map((item) => item.randomSearches),
        },
        {
          name: '有条件请求',
          type: 'line',
          smooth: true,
          symbol: 'none',
          data: data.trend.map((item) => item.filteredSearches),
        },
        {
          name: '有条件命中',
          type: 'line',
          smooth: true,
          symbol: 'none',
          data: data.trend.map((item) => item.filteredMatches),
        },
        {
          name: '直接命中',
          type: 'line',
          smooth: true,
          symbol: 'none',
          data: data.trend.map((item) => item.direct),
        },
      ],
    });

    const datesInTerms = [
      ...new Set(data.popularTerms.map((item) => item.date)),
    ];
    const terms = [...new Set(data.popularTerms.map((item) => item.term))];
    const termCount = new Map(
      data.popularTerms.map((item) => [
        `${item.date}:${item.term}`,
        item.count,
      ]),
    );
    renderTerms({
      color: ['#0f766e', '#0891b2', '#7c3aed', '#db2777', '#ea580c'],
      grid: { left: 12, right: 16, top: 28, bottom: 12, containLabel: true },
      legend: { data: terms, top: 0, type: 'scroll' },
      tooltip: { trigger: 'axis' },
      xAxis: { boundaryGap: false, data: datesInTerms, type: 'category' },
      yAxis: { type: 'value' },
      series: terms.map((term) => ({
        name: term,
        type: 'line',
        smooth: true,
        symbol: 'none',
        data: datesInTerms.map((date) => termCount.get(`${date}:${term}`) ?? 0),
      })),
    });

    const termTotal = new Map<string, number>();
    for (const item of data.popularTerms) {
      termTotal.set(item.term, (termTotal.get(item.term) || 0) + item.count);
    }
    const top5Terms = [...termTotal.entries()]
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, value]) => ({ name, value }));

    renderTermPie({
      legend: { bottom: '2%', left: 'center' },
      series: [
        {
          animationDelay() {
            return Math.random() * 100;
          },
          animationEasing: 'exponentialInOut',
          animationType: 'scale',
          avoidLabelOverlap: false,
          color: ['#0f766e', '#0891b2', '#7c3aed', '#db2777', '#ea580c'],
          data: top5Terms,
          emphasis: {
            label: { fontSize: '12', fontWeight: 'bold', show: true },
          },
          itemStyle: { borderRadius: 10, borderWidth: 2 },
          label: { position: 'center', show: false },
          labelLine: { show: false },
          name: '总量分布',
          radius: ['40%', '65%'],
          type: 'pie',
        },
      ],
      tooltip: { trigger: 'item' },
    });
  } catch (error) {
    if (current === revision) statistics.value = undefined;
    throw error;
  } finally {
    if (current === revision) loading.value = false;
  }
}

const [Filters] = useVbenForm<{
  granularity: Granularity;
  range?: [string, string];
}>({
  showDefaultActions: false,
  commonConfig: { hideLabel: true, formItemClass: 'mb-0' },
  wrapperClass: 'grid-cols-1 gap-3 sm:grid-cols-[auto_18rem]',
  schema: [
    {
      fieldName: 'granularity',
      component: 'RadioGroup',
      label: '统计粒度',
      defaultValue: granularity.value,
      componentProps: {
        optionType: 'button',
        options: [
          { label: '按日期', value: 'date' },
          { label: '按小时', value: 'hour' },
        ],
      },
    },
    {
      fieldName: 'range',
      component: 'RangePicker',
      label: '请求日期',
      defaultValue: range.value,
      componentProps: { valueFormat: 'YYYY-MM-DD' },
    },
  ],
  handleValuesChange(values) {
    granularity.value = values.granularity;
    range.value = values.range?.length === 2 ? values.range : undefined;
    void load();
  },
});

onMounted(load);
</script>

<template>
  <Page v-loading="loading">
    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-lg font-semibold">匹配统计</h1>
        <p class="text-muted-foreground text-sm">
          按请求日期（UTC）统计，默认全部日期。两项命中率均以有条件请求（含待澄清）为分母。返回方案即命中，含直接匹配方案即直接命中，每个请求只计一次。
          <Tag
            v-if="schemeCode"
            closable
            @close="navigate('MatchAnalytics', {})"
          >
            推荐过 {{ schemeCode }} 的请求
          </Tag>
        </p>
      </div>
      <Filters />
    </div>

    <div
      v-if="statistics"
      class="mb-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4"
    >
      <Card
        v-for="item in overviewItems"
        :key="item.title"
        class="analytics-overview-card"
      >
        <div class="flex items-start justify-between">
          <div>
            <div class="text-muted-foreground text-sm">{{ item.title }}</div>
            <div
              class="mt-3 flex items-baseline gap-1 text-3xl font-semibold tracking-tight"
            >
              <span v-if="item.value === null" class="text-base">暂无数据</span>
              <VbenCountToAnimator
                v-else
                :end-val="item.value"
                :decimals="item.suffix ? 2 : 0"
                :suffix="item.suffix"
              />
            </div>
          </div>
          <div class="analytics-overview-icon" :class="`is-${item.tone}`">
            <component :is="item.icon" class="size-5" />
          </div>
        </div>
      </Card>
    </div>

    <Card v-if="statistics">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          v-model:value="tab"
          :options="[
            { value: 'ranking', label: '推荐排行' },
            { value: 'gaps', label: '零命中分析' },
            { value: 'coverage', label: '方案覆盖' },
          ]"
        />
        <div class="flex flex-wrap gap-2">
          <Button
            v-for="item in [
              {
                label: '有结果（含随机）',
                value: 'matched',
                count: statistics.overview.matchedSearches,
              },
              {
                label: '零命中',
                value: 'no_match',
                count: statistics.overview.noMatchSearches,
              },
              {
                label: '待澄清',
                value: 'needs_clarification',
                count: statistics.overview.clarificationSearches,
              },
            ]"
            :key="item.value"
            :disabled="!canRecords"
            @click="records({ status: item.value })"
          >
            {{ item.label }} {{ item.count }}
          </Button>
        </div>
      </div>
      <Grid>
        <template #toolbar-actions>
          <p
            v-if="tab === 'ranking'"
            class="text-muted-foreground whitespace-normal text-sm"
          >
            每次请求对同一方案只计一次推荐，含随机推荐，不代表实际曝光。自
            {{
              formatDateTime(statistics.trackingStartedAt)
            }}（本地时间）起追踪推荐后 7
            天内的详情访问、品牌调整任务和询价，每项按请求和方案去重。标准询价建项只计一次。
            <template v-if="canProjects">
              已成交推荐仅计有可核验项目关联且项目当前已成交的推荐，成交时间不限。
            </template>
            点击率与询价转化率均以可追踪推荐为分母，— 表示无可追踪数据。
          </p>
          <div
            v-else
            class="flex flex-wrap items-center gap-3 whitespace-normal"
          >
            <template v-if="tab === 'gaps'">
              <VbenSelect
                v-model="gapDimension"
                class="w-36"
                :options="gapOptions"
              />
              <span class="text-muted-foreground text-sm">统计所选日期内全部零命中请求。同一请求可归入多个原因或风格。</span>
            </template>
            <template v-else>
              <VbenSelect
                v-model="dimension"
                class="w-36"
                :options="dimensions.filter((item) => item.value !== 'reason')"
              />
              <span class="text-muted-foreground text-sm">当前全库可匹配方案，独立于请求日期和推荐方案筛选。不同分组可重复计入同一方案。</span>
            </template>
          </div>
        </template>
        <template #schemeCode="{ row }">
          <template v-if="'schemeCode' in row">
            <Button
              v-if="canRecords"
              type="link"
              size="small"
              @click="records({ schemeCode: row.schemeCode })"
            >
              {{ row.schemeCode }}
            </Button>
            <span v-else>{{ row.schemeCode }}</span>
          </template>
        </template>
        <template #metric="{ row, column }">
          <span v-if="'schemeCode' in row">{{
            displayMetric(row, column.field)
          }}</span>
        </template>
        <template #count="{ row }">
          <template v-if="'count' in row">
            <Button
              v-if="canRecords && tab === 'gaps'"
              type="link"
              size="small"
              @click="records(gapQuery(row))"
            >
              {{ row.count }}
            </Button>
            <span v-else>{{ row.count }}</span>
          </template>
        </template>
        <template #codes="{ row: record }">
          <template v-if="'codes' in record">
            <Tag v-if="!record.count" color="warning">缺口</Tag>
            <div
              v-else-if="canSchemes"
              class="flex max-h-24 max-w-xl flex-wrap gap-1 overflow-auto"
            >
              <Button
                v-for="code in record.codes"
                :key="code"
                type="link"
                size="small"
                @click="navigate('SchemeList', { code })"
              >
                {{ code }}
              </Button>
            </div>
            <span v-else>{{ record.codes.join('、') }}</span>
          </template>
        </template>
      </Grid>
    </Card>
    <div
      v-show="statistics || loading"
      class="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[2fr_1fr]"
    >
      <div class="flex flex-col">
        <Card title="匹配趋势" class="flex-1">
          <EchartsUI ref="trendRef" height="520px" />
        </Card>
      </div>
      <div class="flex flex-col">
        <Card title="热门需求词" extra="AI 筛选 · 按日期" class="flex-1">
          <EchartsUI ref="termRef" height="240px" />
          <Divider dashed style="margin: 16px 0 8px">
            <span class="text-muted-foreground text-xs">总量分布</span>
          </Divider>
          <EchartsUI ref="termPieRef" height="240px" />
        </Card>
      </div>
    </div>
  </Page>
</template>

<style scoped>
.analytics-overview-card {
  border: 1px solid hsl(var(--border));
  box-shadow: 0 12px 28px rgb(15 23 42 / 5%);
}

.analytics-overview-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
}

.is-amber {
  color: #b45309;
  background: #fef3c7;
}

.is-blue {
  color: #1d4ed8;
  background: #dbeafe;
}

.is-green {
  color: #15803d;
  background: #dcfce7;
}

.is-rose {
  color: #be123c;
  background: #ffe4e6;
}
</style>
