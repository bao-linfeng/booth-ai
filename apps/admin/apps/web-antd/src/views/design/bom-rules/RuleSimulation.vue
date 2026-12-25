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

import {
  Alert,
  Button,
  Drawer,
  Flex,
  InputSearch,
  Pagination,
  Select,
  Table,
  TabPane,
  Tabs,
  Tag,
  Tooltip,
} from 'ant-design-vue';

import { listDesignBomVersionsApi } from '#/api/core/design/bom';
import { ruleApi } from '#/api/core/design/bom-rules';
import { listDesigns } from '#/api/core/design/records';

import { materialRows } from './comparison';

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
const kinds = {
  added: '新增',
  removed: '移除',
  quantity: '数量',
  spec: '规格',
  basis: '计算依据',
  issues: '待核事项',
  metric: '指标',
};
const source = ref<SimulationSource>('case');
const id = ref<string | undefined>(cases[0]?.value);
const options = ref(cases);
const keyword = ref('');
const page = ref(1);
const total = ref(0);
const result = shallowRef<Simulation>();
const loading = ref(false);
const running = ref(false);
const tab = ref('diff');
const rows = computed(() =>
  result.value
    ? materialRows(result.value.current.rows, result.value.draft.rows)
    : [],
);
const selected = shallowRef<(typeof rows.value)[number]>();
const columns = [
  { title: '位置', dataIndex: ['item', 'location'] },
  { title: '物料', dataIndex: ['item', 'name'] },
  { title: '料号', dataIndex: ['item', 'sku'] },
  { title: '规格', dataIndex: ['item', 'spec'] },
  { title: '单位', dataIndex: ['item', 'unit'] },
  { title: '生效', dataIndex: 'current' },
  { title: '草稿', dataIndex: 'draft' },
  { title: '差异', key: 'delta' },
  { title: '操作', key: 'detail' },
];
let sequence = 0;
async function load(next = 1) {
  const request = ++sequence;
  id.value = undefined;
  page.value = next;
  total.value = 0;
  options.value = [];
  loading.value = true;
  try {
    if (source.value === 'case') {
      options.value = cases;
      id.value = cases[0]?.value;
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
    <Flex wrap="wrap" align="center" gap="middle">
      <Select v-model:value="source" class="w-40" :options="sources" />
      <InputSearch
        v-if="source !== 'case'"
        v-model:value="keyword"
        class="w-56"
        placeholder="按名称检索"
        @search="load()"
      />
      <Select
        v-model:value="id"
        class="w-80 max-w-full"
        :options="options"
        :loading="loading"
        placeholder="请选择试算数据"
      />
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
      <Table
        v-if="tab === 'diff'"
        class="whitespace-pre-line break-words"
        size="small"
        :pagination="false"
        :data-source="
          result.differences.map((item, key) => ({
            ...item,
            key,
            category: kinds[item.kind],
          }))
        "
        :columns="[
          { title: '变化类型', dataIndex: 'category' },
          { title: '项目', dataIndex: 'label' },
          { title: '生效', dataIndex: 'before' },
          { title: '草稿', dataIndex: 'after' },
        ]"
      />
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
      <Table
        v-else
        size="small"
        :columns="columns"
        :data-source="rows"
        :scroll="{ x: 780 }"
        :pagination="false"
      >
        <template #bodyCell="{ column, record }">
          <Tag
            v-if="column.key === 'delta' && record.delta"
            :color="record.delta > 0 ? 'green' : 'orange'"
          >
            {{ record.delta > 0 ? '+' : '' }}{{ record.delta }}
          </Tag>
          <template v-else-if="column.key === 'delta'">0</template>
          <Tooltip v-if="column.key === 'detail'" title="计算过程">
            <Button
              type="link"
              size="small"
              aria-label="计算过程"
              @click="selected = rows.find((r) => r.key === record.key)"
            >
              <span class="icon-[lucide--list-tree]"></span>
            </Button>
          </Tooltip>
        </template>
      </Table>
    </template>
  </Flex>
  <Drawer
    :open="!!selected"
    :title="`${selected?.item.name ?? '物料'} · 计算过程`"
    width="540"
    @close="selected = undefined"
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
        <Tag>{{ version }}</Tag>{{ row.location }} · {{ row.qty }} {{ row.unit }}
        <p v-for="(entry, j) in row.basis" :key="j" class="mt-2">
          {{ entry.location }} · {{ entry.rule }} · {{ entry.formula }} →
          {{ entry.qty }} {{ row.unit }}
        </p>
      </div>
    </template>
  </Drawer>
</template>
