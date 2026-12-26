<script setup lang="ts">
import type { SchemeListRow, SchemeOptionsResult } from '#/api/core/schemes';

import { computed, ref } from 'vue';

import { useAccess } from '@vben/access';
import { formatDateTime } from '@vben/utils';

import { Button, Input, message, Modal, Select, Tag } from 'ant-design-vue';

import { requestClient } from '#/api/request';

const props = defineProps<{
  selection: () => SchemeListRow[];
  options: SchemeOptionsResult;
  labels: Record<string, string>;
}>();
const emit = defineEmits<{ done: [] }>();
const actions = {
  check: '发布检查',
  tags: '批量打标',
  publish: '批量发布',
  unpublish: '批量下架',
};
type Action = keyof typeof actions;
interface Row {
  code: string;
  errors: string[];
  published?: boolean;
  before?: string[];
  after?: string[];
  action?: Action;
  reason?: string;
  createdAt?: string;
}
interface Result {
  batchId: string;
  rows: Row[];
}
const { hasAccessByCodes } = useAccess();
const permissions = {
  check: 'readiness',
  tags: 'update',
  publish: 'publish',
  unpublish: 'unpublish',
};
const choices = (Object.keys(actions) as Action[])
  .filter(
    (key) =>
      hasAccessByCodes([`schemes.${permissions[key]}`]) &&
      (key !== 'publish' || hasAccessByCodes(['schemes.readiness'])),
  )
  .map((value) => ({ value, label: actions[value] }));
const dictionaries = {
  industryIds: 'industry',
  featureIds: 'key_feature',
  zoneIds: 'functional_zone',
  keywords: '',
};
const action = ref<Action>(choices[0]?.value ?? 'check');
const field = ref<keyof typeof dictionaries>('featureIds');
const mode = ref('append');
const values = ref<string[]>([]);
const busy = ref(false);
const finished = ref(false);
const history = ref(false);
const open = ref(false);
const codes = ref<string[]>([]);
const filter = ref<string>();
const reason = ref('');
const result = ref<Result>();
const rows = computed(() => result.value?.rows ?? []);
const failures = computed(() => rows.value.filter((row) => row.errors.length));
const errors = computed(() =>
  [...new Set(rows.value.flatMap((row) => row.errors))].map((value) => ({
    value,
    label: value,
  })),
);
const visible = computed(() =>
  rows.value.filter(
    (row) => !filter.value || row.errors.includes(filter.value),
  ),
);
const path = '/v1/admin/schemes/bulk/';
function labelFor(ids: string[] = []) {
  return ids.map((id) => props.labels[id] ?? id).join('、') || '无';
}
async function start(records = false) {
  codes.value = props.selection().map((row) => row.code);
  if (!records && codes.value.length === 0)
    return message.info('请先勾选当前页的方案');
  history.value = records;
  finished.value = false;
  reason.value = '';
  values.value = [];
  filter.value = undefined;
  result.value = undefined;
  open.value = true;
  if (records) {
    busy.value = true;
    try {
      const data = await requestClient.get<{ items: Row[] }>(`${path}failures`);
      result.value = { batchId: '', rows: data.items };
    } finally {
      busy.value = false;
    }
  } else if (action.value !== 'tags') await run(false);
}
async function run(commit: boolean) {
  if (busy.value) return;
  if (commit && !reason.value.trim()) return message.warning('请填写操作原因');
  if (action.value === 'tags' && values.value.length === 0)
    return message.warning('请先选择标签');
  busy.value = true;
  try {
    const tags =
      action.value === 'tags'
        ? { field: field.value, mode: mode.value, values: values.value }
        : {};
    result.value = await requestClient.post<Result>(
      path + (commit ? 'commit' : 'preview'),
      commit
        ? { batchId: result.value?.batchId, reason: reason.value.trim() }
        : { codes: codes.value, action: action.value, ...tags },
    );
    filter.value = undefined;
    if (commit) {
      finished.value = true;
      emit('done');
      message.info(`操作完成，失败 ${failures.value.length} 项`);
    }
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Button v-if="choices.length" @click="start()">批量操作</Button>
  <Button v-if="choices.length" @click="start(true)">失败记录</Button>
  <Modal
    v-model:open="open"
    :width="780"
    :title="
      history
        ? '我的批量操作失败记录（最近 100 条）'
        : `批量操作 · 已选 ${codes.length} 套`
    "
    :footer="null"
    :closable="!busy"
    :mask-closable="!busy"
    :keyboard="!busy"
  >
    <div v-loading="busy" class="space-y-4 py-3">
      <div v-if="!history && !finished" class="flex flex-wrap gap-2">
        <Select
          v-model:value="action"
          class="w-32"
          :options="choices"
          :disabled="busy"
          @change="result = undefined"
        />
        <template v-if="action === 'tags'">
          <Select
            v-model:value="field"
            :disabled="busy"
            class="w-28"
            :options="[
              { value: 'industryIds', label: '行业' },
              { value: 'featureIds', label: '特征' },
              { value: 'zoneIds', label: '分区' },
              { value: 'keywords', label: '关键词' },
            ]"
            @change="
              values = [];
              result = undefined;
            "
          />
          <Select
            v-model:value="mode"
            :disabled="busy"
            class="w-24"
            :options="[
              { value: 'append', label: '追加' },
              { value: 'remove', label: '移除' },
              { value: 'replace', label: '覆盖' },
            ]"
            @change="result = undefined"
          />
          <Select
            v-model:value="values"
            :disabled="busy"
            class="min-w-48 flex-1"
            :mode="field === 'keywords' ? 'tags' : 'multiple'"
            placeholder="选择标签或输入关键词"
            :options="
              options[dictionaries[field]]?.map((o) => ({
                label: o.label,
                value: o.id,
              })) ?? []
            "
            @change="result = undefined"
          />
        </template>
        <Button :loading="busy" @click="run(false)">预览</Button>
      </div>
      <template v-if="result">
        <div class="flex items-center justify-between">
          <span>共 {{ rows.length }} 项 ·
            {{ finished || history ? '失败' : '异常' }}
            {{ failures.length }} 项</span>
          <Select
            v-model:value="filter"
            class="w-72"
            allow-clear
            placeholder="按异常类型筛选"
            :options="errors"
          />
        </div>
        <div class="max-h-80 overflow-auto">
          <div
            v-for="(row, i) in visible"
            :key="i"
            class="border-border flex flex-wrap items-center gap-2 border-b py-2"
          >
            <strong>{{ row.code }}</strong>
            <template v-if="history">
              {{ row.createdAt && formatDateTime(row.createdAt) }} ·
              {{ row.action && actions[row.action] }} ·
              {{ row.reason }}
            </template>
            <template v-else>
              <Tag v-if="row.published">原已发布</Tag>
              <span v-if="action === 'tags'">{{ labelFor(row.before) }} → {{ labelFor(row.after) }}</span>
            </template>
            <span v-if="row.errors.length" class="text-red-500">{{
              row.errors.join('、')
            }}</span>
            <Tag v-else color="green">{{ finished ? '已完成' : '通过' }}</Tag>
          </div>
        </div>
        <template
          v-if="
            !history &&
            !finished &&
            action !== 'check' &&
            failures.length < rows.length
          "
        >
          <p>
            {{
              action === 'tags'
                ? '标签变更会使已发布方案下线，需重新审核。'
                : action === 'publish'
                  ? '发布后进入客户端匹配范围。'
                  : '下架后退出客户端匹配。'
            }}异常项将跳过。
          </p>
          <div class="flex gap-2">
            <Input
              v-model:value="reason"
              placeholder="填写操作原因"
              :maxlength="500"
            /><Button type="primary" :loading="busy" @click="run(true)">
              确认{{ actions[action] }}（{{ rows.length - failures.length }}）
            </Button>
          </div>
        </template>
      </template>
    </div>
  </Modal>
</template>
