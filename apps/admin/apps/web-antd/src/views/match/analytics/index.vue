<script setup lang="ts">
import type { EchartsUIType } from '@vben/plugins/echarts';

import type { MatchGroup, MatchStatistics } from '#/api/core/match/records';

import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useAccess } from '@vben/access';
import { Page, VbenCountToAnimator } from '@vben/common-ui';
import {
  SvgBellIcon,
  SvgCakeIcon,
  SvgCardIcon,
  SvgDownloadIcon,
} from '@vben/icons';
import { EchartsUI, useEcharts } from '@vben/plugins/echarts';
import { formatDateTime } from '@vben/utils';

import {
  Button,
  Card,
  DatePicker,
  Divider,
  Segmented,
  Select,
  Table,
  Tag,
} from 'ant-design-vue';

import { getMatchStatisticsApi } from '#/api/core/match/records';

import { dimensionLabels, gapQuery, metric } from '../analysis';

const route = useRoute();
const router = useRouter();
const { hasAccessByCodes } = useAccess();
const canRecords = hasAccessByCodes(['match-records.read']);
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
  ['projectSaves', '项目保存'],
  ['inquiries', '询价次数'],
  ['conversionRate', '询价转化率'],
].map(([key, title]) => ({ key, dataIndex: key, title }));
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
      title: '命中率',
      value: searches
        ? ((overview?.matchedSearches ?? 0) / searches) * 100
        : null,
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
      color: ['#2563eb', '#16a34a', '#f97316'],
      grid: { left: 12, right: 16, top: 28, bottom: 12, containLabel: true },
      legend: { data: ['匹配请求数', '命中数', '用户匹配请求数'], top: 0 },
      tooltip: { trigger: 'axis' },
      xAxis: {
        boundaryGap: false,
        data: data.trend.map((item) => item.date),
        type: 'category',
      },
      yAxis: { type: 'value' },
      series: [
        {
          name: '匹配请求数',
          type: 'line',
          smooth: true,
          symbol: 'none',
          data: data.trend.map((item) => item.searches),
        },
        {
          name: '命中数',
          type: 'line',
          smooth: true,
          symbol: 'none',
          data: data.trend.map((item) => item.matched),
        },
        {
          name: '用户匹配请求数',
          type: 'line',
          smooth: true,
          symbol: 'none',
          data: data.trend.map((item) => item.loggedIn),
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

function updateGranularity(value: number | string) {
  if (value !== 'date' && value !== 'hour') return;
  granularity.value = value;
  load();
}

onMounted(load);
</script>

<template>
  <Page v-loading="loading">
    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-lg font-semibold">匹配统计</h1>
        <p class="text-muted-foreground text-sm">
          按请求日期（UTC）统计，默认全部日期。命中率为命中请求数占全部请求数的比例。
          <Tag
            v-if="schemeCode"
            closable
            @close="navigate('MatchAnalytics', {})"
          >
            推荐过 {{ schemeCode }} 的请求
          </Tag>
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <Segmented
          :value="granularity"
          :options="[
            { label: '按日期', value: 'date' },
            { label: '按小时', value: 'hour' },
          ]"
          @change="updateGranularity"
        />
        <DatePicker.RangePicker
          v-model:value="range"
          value-format="YYYY-MM-DD"
          @change="load"
        />
      </div>
    </div>

    <div
      v-if="statistics"
      class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4"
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
              <span v-if="item.value === null">—</span>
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

    <Card v-if="statistics" class="mt-4">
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
                label: '已命中',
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
      <template v-if="tab === 'ranking'">
        <p class="text-muted-foreground mb-3 text-sm">
          每次请求对同一方案只计一次推荐，含随机推荐，不代表实际曝光。自
          {{
            formatDateTime(statistics.trackingStartedAt)
          }}（本地时间）起追踪推荐后 7
          天内的详情访问、品牌调整任务创建、保存与询价，每项按请求和方案去重。标准询价同时保存项目。点击率与询价转化率均以可追踪推荐为分母，—
          表示无可追踪数据。
        </p>
        <Table
          size="small"
          row-key="schemeCode"
          :columns="rankColumns"
          :data-source="statistics.ranking"
          :scroll="{ x: 1000 }"
        >
          <template #bodyCell="{ column, record, text }">
            <template v-if="column.key === 'schemeCode'">
              <Button
                v-if="canRecords"
                type="link"
                size="small"
                @click="records({ schemeCode: record.schemeCode })"
              >
                {{ text }}
              </Button>
              <span v-else>{{ text }}</span>
            </template>
            <template v-else>
              {{
                metric(
                  text,
                  ['clickRate', 'conversionRate'].includes(String(column.key)),
                )
              }}
            </template>
          </template>
        </Table>
      </template>
      <template v-else-if="tab === 'gaps'">
        <div class="mb-3 flex flex-wrap items-center gap-3">
          <Select
            v-model:value="gapDimension"
            class="w-36"
            :options="gapOptions"
          />
          <span class="text-muted-foreground text-sm">统计所选日期内全部零命中请求。同一请求可归入多个原因或风格。</span>
        </div>
        <Table
          :key="gapDimension"
          size="small"
          row-key="value"
          :data-source="
            statistics.gaps.filter((g) => g.dimension === gapDimension)
          "
          :columns="[
            { title: dimensionLabels[gapDimension], dataIndex: 'label' },
            { title: '零命中请求数', dataIndex: 'count' },
          ]"
        >
          <template #bodyCell="{ column, record, text }">
            <Button
              v-if="canRecords && column.dataIndex === 'count'"
              type="link"
              size="small"
              @click="records(gapQuery(record as MatchGroup))"
            >
              {{ text }}
            </Button>
          </template>
        </Table>
      </template>
      <template v-else>
        <div class="mb-3 flex flex-wrap items-center gap-3">
          <Select
            v-model:value="dimension"
            class="w-36"
            :options="dimensions.filter((item) => item.value !== 'reason')"
          />
          <span class="text-muted-foreground text-sm">当前全库可匹配方案，独立于请求日期和推荐方案筛选。不同分组可重复计入同一方案。</span>
        </div>
        <Table
          :key="dimension"
          size="small"
          row-key="value"
          :data-source="
            statistics.coverage.filter((g) => g.dimension === dimension)
          "
          :columns="[
            { title: dimensionLabels[dimension], dataIndex: 'label' },
            { title: '可匹配方案数', dataIndex: 'count' },
            { title: '方案编号', dataIndex: 'codes' },
          ]"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.dataIndex === 'codes'">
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
        </Table>
      </template>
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
