<script setup lang="ts">
import type { Component } from 'vue';

import type {
  RuleLock,
  RuleSystem,
  Simulation,
  SimulationSource,
} from '#/api/core/design/bom-rules';

import { computed, ref, shallowRef, watch } from 'vue';

import { useAccess } from '@vben/access';
import { useVbenDrawer } from '@vben/common-ui';

import {
  Alert,
  Button,
  Flex,
  Pagination,
  TabPane,
  Tabs,
  Tag,
  Tooltip,
} from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { listDesignBomVersionsApi } from '#/api/core/design/bom';
import { ruleApi } from '#/api/core/design/bom-rules';
import { listDesigns } from '#/api/core/design/records';

import DifferenceGrid from './DifferenceGrid.vue';

const props = defineProps<{
  system: RuleSystem;
  preview?: Component;
  lock: RuleLock;
  disabled: boolean;
}>();
const { hasAccessByCodes } = useAccess();
const sources = computed(() => [
  { label: '标准测试案例', value: 'case' },
  {
    label: '设计记录',
    value: 'design',
    disabled:
      !hasAccessByCodes(['design-records.read']) ||
      !hasAccessByCodes(['design-records.detail']),
  },
  {
    label: '历史设计清单',
    value: 'bom',
    disabled: !hasAccessByCodes(['design-bom.read']),
  },
]);
const cases = props.system.cases.map(({ id, name }) => ({
  value: id,
  label: name,
}));
const api = ruleApi(props.system.productSystemCode);
const source = ref<SimulationSource>('case');
const id = ref<string | undefined>(cases[0]?.value);
const options = ref(cases);
const keyword = ref('');
const page = ref(1);
const total = ref(0);
const result = shallowRef<Simulation>();
const loading = ref(false);
const running = ref(false);
const [FilterForm, filterApi] = useVbenForm<{
  source: SimulationSource;
  keyword: string;
  id?: string;
}>({
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1 gap-x-4 md:grid-cols-3',
  commonConfig: { formItemClass: 'mb-0', labelWidth: 72 },
  schema: [
    {
      component: 'Select',
      fieldName: 'source',
      label: '数据来源',
      defaultValue: source.value,
      componentProps: () => ({ options: sources.value, allowClear: false }),
    },
    {
      component: 'Input',
      fieldName: 'keyword',
      label: '名称',
      defaultValue: '',
      dependencies: {
        triggerFields: ['source'],
        show: (values) => values.source !== 'case',
      },
      componentProps: { placeholder: '按名称检索', onPressEnter: () => load() },
    },
    {
      component: 'Select',
      fieldName: 'id',
      label: '试算数据',
      defaultValue: id.value,
      componentProps: () => ({
        options: options.value,
        loading: loading.value,
        placeholder: '请选择试算数据',
      }),
    },
  ],
  handleValuesChange(values, changed) {
    if (changed.includes('source')) source.value = values.source;
    if (changed.includes('keyword')) keyword.value = values.keyword ?? '';
    if (changed.includes('id')) id.value = values.id;
  },
});
const tab = ref('diff');
const rows = computed(() => result.value?.materials ?? []);
const selected = shallowRef<(typeof rows.value)[number]>();
const [Drawer, drawerApi] = useVbenDrawer({
  destroyOnClose: true,
  footer: false,
  onOpenChange(open) {
    if (!open) selected.value = undefined;
  },
});
watch(selected, (row) => {
  if (row) drawerApi.open();
  else void drawerApi.close();
});
const [MaterialGrid, gridApi] = useVbenVxeGrid<(typeof rows.value)[number]>({
  gridClass: 'p-0',
  gridOptions: {
    columns: [
      { title: '位置', field: 'item.location', minWidth: 110 },
      { title: '物料', field: 'item.name', minWidth: 120 },
      { title: '料号', field: 'item.sku', minWidth: 120 },
      { title: '规格', field: 'item.spec', minWidth: 110 },
      { title: '单位', field: 'item.unit', width: 70 },
      { title: '生效', field: 'current', minWidth: 80 },
      { title: '草稿', field: 'draft', minWidth: 80 },
      {
        title: '差异',
        field: 'delta',
        slots: { default: 'delta' },
        minWidth: 80,
      },
      {
        title: '操作',
        slots: { default: 'detail' },
        fixed: 'right',
        width: 72,
      },
    ],
    rowConfig: { keyField: 'key' },
    pagerConfig: { enabled: false },
    proxyConfig: { enabled: false },
  },
});
watch(rows, (data) => gridApi.setGridOptions({ data }), { immediate: true });
let sequence = 0;
async function load(next = 1) {
  const request = ++sequence;
  id.value = source.value === 'case' ? cases[0]?.value : undefined;
  void filterApi.setFieldValue('id', id.value);
  page.value = next;
  total.value = 0;
  options.value = [];
  loading.value = true;
  try {
    if (source.value === 'case') {
      options.value = cases;
      return;
    }
    const params = {
      page: next,
      pageSize: 20,
      keyword: keyword.value.trim() || undefined,
      productSystemId: props.system.id,
    };
    const data =
      source.value === 'bom'
        ? await listDesignBomVersionsApi(params)
        : await listDesigns(params);
    if (sequence !== request) return;
    total.value = data.total;
    options.value = data.items.map((item) => ({
      value: 'id' in item ? item.id : item.designId,
      label: [
        item.name,
        item.username,
        'revision' in item ? `清单 v${item.revision}` : item.updatedAt,
      ].join(' · '),
    }));
  } catch {
    /* requestClient reports errors */
  } finally {
    if (sequence === request) loading.value = false;
  }
}
watch(source, () => {
  keyword.value = '';
  void filterApi.setFieldValue('keyword', '');
  void load();
});
let generation = 0;
watch(
  () => [id.value, source.value, props.lock, props.disabled],
  () => {
    generation++;
    running.value = false;
    result.value = undefined;
    selected.value = undefined;
  },
);
async function run() {
  if (!id.value || props.disabled) return;
  const token = ++generation;
  running.value = true;
  result.value = undefined;
  try {
    const data = await api.simulate(props.lock, source.value, id.value);
    if (token === generation) {
      result.value = data;
      tab.value = 'diff';
    }
  } catch {
    /* requestClient reports errors */
  } finally {
    if (token === generation) running.value = false;
  }
}
</script>
<template>
  <Flex vertical gap="middle">
    <Alert
      v-if="disabled"
      type="info"
      show-icon
      message="请先保存草稿并修正校验错误，再对比生效版本与草稿。"
    />
    <FilterForm />
    <Flex wrap="wrap" align="center" gap="middle">
      <Button v-if="source !== 'case'" :loading="loading" @click="load()">
        检索
      </Button>
      <Pagination
        v-if="total > 20"
        simple
        :current="page"
        :page-size="20"
        :total="total"
        @change="load"
      />
      <Button
        type="primary"
        :loading="running"
        :disabled="disabled || !id || loading"
        @click="run"
      >
        开始试算
      </Button>
    </Flex>
    <template v-if="result">
      <div class="max-w-xl">
        <component :is="preview" v-if="preview" :layout="result.layout" />
      </div>
      <Tabs v-model:active-key="tab" :tab-bar-style="{ marginBottom: 0 }">
        <TabPane key="diff" :tab="`全部变化（${result.differences.length}）`" />
        <TabPane key="all" tab="完整清单" />
        <TabPane key="notes" tab="待核事项" />
      </Tabs>
      <DifferenceGrid v-if="tab === 'diff'" :rows="result.differences" />
      <div v-else-if="tab === 'notes'" class="grid gap-4 md:grid-cols-2">
        <div
          v-for="(bom, label) in {
            生效版本: result.current,
            草稿: result.draft,
          }"
          :key="label"
          class="flex flex-col gap-2 rounded-md border p-4"
        >
          <strong>{{ label }}</strong>
          <template v-if="bom.issues?.length">
            <Alert
              v-for="(issue, i) in bom.issues"
              :key="i"
              :type="issue.severity"
              :message="issue.message"
              :description="issue.path"
            />
          </template>
          <p v-else-if="!bom.notes?.length">无待核事项</p>
          <template v-else>
            <p v-for="(note, i) in bom.notes" :key="i">{{ note }}</p>
          </template>
        </div>
      </div>
      <MaterialGrid v-else>
        <template #delta="{ row: record }">
          <Tag
            v-if="record.delta"
            :color="record.delta > 0 ? 'green' : 'orange'"
          >
            {{ record.delta > 0 ? '+' : '' }}{{ record.delta }}
          </Tag>
          <template v-else>0</template>
        </template>
        <template #detail="{ row: record }">
          <Tooltip title="计算过程">
            <Button
              type="link"
              size="small"
              aria-label="计算过程"
              @click="selected = record"
            >
              <span class="icon-[lucide--list-tree]"></span>
            </Button>
          </Tooltip>
        </template>
      </MaterialGrid>
    </template>
  </Flex>
  <Drawer
    class="w-[540px] max-w-full"
    :title="`${selected?.item.name ?? '物料'} · 计算过程`"
  >
    <template v-if="selected">
      <p>
        {{ selected.item.sku }} · {{ selected.item.spec }} · 生效
        {{ selected.current }} → 草稿 {{ selected.draft }}
        {{ selected.item.unit }}
      </p>
      <div
        v-for="({ row, version }, i) in selected.sources"
        :key="i"
        class="mt-4"
      >
        <Tag>{{ version === 'current' ? '生效' : '草稿' }}</Tag>
        <span>{{ row.location }} · {{ row.qty }} {{ row.unit }}</span>
        <p v-for="(entry, j) in row.basis" :key="j" class="mt-2">
          {{ entry.location }} · {{ entry.rule }} · {{ entry.formula }} →
          {{ entry.qty }} {{ row.unit }}
        </p>
      </div>
    </template>
  </Drawer>
</template>
