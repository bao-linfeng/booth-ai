<script setup lang="ts">
import type { RuleEditor } from './registry';

import type {
  DesignBomRuleVersion,
  RuleDraft,
  RuleSystem,
  ValidationResult,
} from '#/api/core/design/bom-rules';

import { computed, onMounted, ref, shallowRef } from 'vue';

import { useAccess } from '@vben/access';
import { cloneDeep, formatDateTime } from '@vben/utils';

import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Flex,
  Input,
  message,
  Modal,
  Spin,
  Table,
  TabPane,
  Tabs,
  Tag,
  Tooltip,
} from 'ant-design-vue';

import { ruleApi } from '#/api/core/design/bom-rules';

import { settingsRows } from './comparison';
import RuleSimulation from './RuleSimulation.vue';
import RuleVersions from './RuleVersions.vue';

const props = defineProps<{ system: RuleSystem; editor: RuleEditor }>();
const api = ruleApi(props.system.productSystemCode);
const { hasAccessByCodes } = useAccess();
const canEdit = computed(() => hasAccessByCodes(['design-bom-rules.write']));
const canPublish = computed(() =>
  hasAccessByCodes(['design-bom-rules.publish']),
);
const canSimulate = computed(
  () =>
    props.system.capabilities.simulation &&
    hasAccessByCodes(['design-bom-rules.simulate']),
);
const tab = ref('overview');
const active = shallowRef<DesignBomRuleVersion>();
const draft = shallowRef<null | RuleDraft>(null);
const settings = ref<unknown>();
const description = ref('');
const pending = ref('');
const dirty = computed(
  () =>
    description.value !== (draft.value?.description ?? '') ||
    JSON.stringify(settings.value) !==
      JSON.stringify(draft.value?.settings ?? active.value?.settings),
);
const lock = computed(() => ({
  expectedVersion: active.value?.version ?? 0,
  expectedRevision: draft.value?.revision ?? 0,
}));
const ready = computed(() => !!draft.value && !dirty.value && !pending.value);
const history = shallowRef<DesignBomRuleVersion>();
const publishOpen = ref(false);
const onlyChanges = ref(true);
const validation = ref<ValidationResult & { reviewToken?: string }>();
const comparison = computed(() => {
  if (!active.value || !settings.value) return [];
  return settingsRows(
    active.value.settings,
    history.value?.settings ?? settings.value,
    props.editor.labels,
  ).filter((row) => !onlyChanges.value || row.changed);
});
const summary = computed(() => props.editor.summaries(settings.value));
const writing = computed(() =>
  ['publish', 'replace', 'save'].includes(pending.value),
);
defineExpose({ dirty, writing });
async function perform(action: string, fn: () => Promise<void>) {
  if (pending.value) return;
  pending.value = action;
  try {
    await fn();
  } catch {
    /* requestClient displays errors without replacing local edits */
  } finally {
    pending.value = '';
  }
}
function accept(value: null | RuleDraft) {
  draft.value = value;
  description.value = value?.description ?? '';
  settings.value = cloneDeep(value?.settings ?? active.value?.settings);
  validation.value = value?.validation;
  history.value = undefined;
  publishOpen.value = false;
}
function load() {
  return perform('load', async () => {
    const [version, saved] = await Promise.all([api.current(), api.draft()]);
    active.value = version;
    accept(saved);
  });
}
onMounted(load);
function refresh() {
  if (dirty.value)
    Modal.confirm({ title: '放弃未保存修改并重新加载？', onOk: load });
  else void load();
}
function save() {
  if (!settings.value || !canEdit.value) return;
  const body = {
    ...lock.value,
    settings: settings.value,
    description: description.value.trim(),
  };
  void perform('save', async () => {
    accept(await api.save(body));
    message.success('草稿已保存，发布后生效');
  });
}
function replaceDraft(version?: number) {
  Modal.confirm({
    title: version ? `从 v${version} 恢复为新草稿？` : '放弃当前草稿？',
    content: '现有草稿和未保存的修改将被替换，生效版本保持不变。',
    onOk: () =>
      perform('replace', async () => {
        if (version) accept(await api.restore(version, lock.value));
        else {
          await api.discard(lock.value);
          accept(null);
        }
        tab.value = 'overview';
        message.success(version ? '已恢复为草稿' : '已放弃草稿');
      }),
  });
}
function inspect(version: number) {
  void perform('inspect', async () => {
    publishOpen.value = false;
    history.value = await api.version(version);
    onlyChanges.value = false;
  });
}
function validate(publishing = false) {
  if (!ready.value) return;
  void perform('validate', async () => {
    validation.value = await api.validate(lock.value);
    if (validation.value.errors.length > 0) return;
    if (publishing) {
      history.value = undefined;
      onlyChanges.value = true;
      publishOpen.value = true;
    } else message.success('校验通过');
  });
}
function publish() {
  const token = validation.value?.reviewToken;
  if (!ready.value || !canPublish.value || !token) return;
  void perform('publish', async () => {
    active.value = await api.publish(lock.value, token);
    accept(null);
    publishOpen.value = false;
    tab.value = 'overview';
    message.success(`规则 v${active.value.version} 已生效`);
  });
}
</script>
<template>
  <Spin :spinning="!!pending">
    <Flex vertical gap="middle">
      <Flex justify="space-between" align="center" wrap="wrap" gap="middle">
        <Flex align="center" wrap="wrap" gap="small">
          <template v-if="active">
            <Tag color="green">生效 v{{ active.version }}</Tag>
            <Tag v-if="draft" color="blue">
              草稿 v{{ draft.baseVersion + 1 }} · 修订号
              {{ draft.revision }}
            </Tag>
            <Tag v-if="dirty" color="orange">未保存</Tag>
            <span class="text-muted-foreground">上次发布 {{ formatDateTime(active.createdAt) }} ·
              {{ active.createdBy || '系统' }}</span>
          </template>
        </Flex>
        <Flex wrap="wrap" gap="small">
          <Tooltip title="重新加载">
            <Button aria-label="重新加载" @click="refresh">
              <span class="icon-[lucide--refresh-cw]"></span>
            </Button>
          </Tooltip>
          <Button v-if="canSimulate" @click="tab = 'simulation'">
            计算预览
          </Button>
          <Button v-if="canEdit && draft" danger @click="replaceDraft()">
            放弃草稿
          </Button>
          <Button
            v-if="canEdit"
            :disabled="!summary || (!dirty && !!draft)"
            :loading="pending === 'save'"
            @click="save"
          >
            保存草稿
          </Button>
          <Button :disabled="!ready" @click="validate()">校验草稿</Button>
          <Button
            v-if="canPublish"
            type="primary"
            :disabled="!ready"
            @click="validate(true)"
          >
            发布规则
          </Button>
        </Flex>
      </Flex>
      <template v-if="active && summary">
        <Input
          v-if="canEdit || draft"
          v-model:value="description"
          :disabled="!canEdit || !!pending"
          :maxlength="500"
          show-count
          placeholder="请填写本次调整的原因和影响范围"
          addon-before="修改说明"
        />
        <template v-if="validation && !dirty">
          <Alert
            v-for="(error, index) in validation.errors"
            :key="`error-${index}`"
            type="error"
            :message="error.message"
            :description="
              [error.path, error.sku, error.ruleId, error.sourceId]
                .filter(Boolean)
                .join(' · ')
            "
            show-icon
          />
          <Alert
            v-for="(warning, index) in validation.warnings"
            :key="`warning-${index}`"
            type="warning"
            :message="warning.message"
            :description="
              [warning.path, warning.sku, warning.ruleId, warning.sourceId]
                .filter(Boolean)
                .join(' · ')
            "
            show-icon
          />
        </template>
        <Tabs v-model:active-key="tab" :destroy-inactive-tab-pane="true">
          <TabPane key="overview" tab="配置总览">
            <div class="flex flex-col gap-3">
              <Alert
                type="info"
                :message="editor.description"
                description="下方显示正在编辑的配置。保存草稿后可以试算，发布仅影响新计算，历史清单保留原结果。"
                show-icon
              />
              <div class="divide-y">
                <div
                  v-for="(label, key) in editor.sections"
                  :key="key"
                  class="grid grid-cols-[8rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-4 max-sm:grid-cols-[1fr_auto]"
                >
                  <strong class="font-semibold">{{ label }}</strong>
                  <span
                    class="text-muted-foreground break-words max-sm:row-start-2"
                    >{{ summary[key] }}</span>
                  <Tooltip :title="`查看${label}`">
                    <Button
                      type="link"
                      size="small"
                      :aria-label="`查看${label}`"
                      @click="tab = key"
                    >
                      <span class="icon-[lucide--chevron-right]"></span>
                    </Button>
                  </Tooltip>
                </div>
              </div>
            </div>
          </TabPane>
          <TabPane
            v-for="(label, key) in editor.sections"
            :key="key"
            :tab="label"
          >
            <component
              :is="editor.component"
              v-model="settings"
              :tab="key"
              :disabled="!canEdit || !!pending"
            />
          </TabPane>
          <TabPane v-if="canSimulate" key="simulation" tab="计算预览">
            <RuleSimulation
              :system="system"
              :preview="editor.preview"
              :lock="lock"
              :disabled="!ready || !!validation?.errors.length"
            />
          </TabPane>
          <TabPane key="versions" tab="历史版本">
            <RuleVersions
              :product-system="system.productSystemCode"
              :key="active.version"
              :active="active.version"
              :can-publish="canPublish"
              :disabled="!!pending"
              @restore="replaceDraft"
              @inspect="inspect"
            />
          </TabPane>
        </Tabs>
      </template>
      <Alert
        v-else-if="!pending"
        type="error"
        message="规则加载失败，请重新加载。"
        show-icon
      />
    </Flex>
  </Spin>

  <Drawer
    width="760"
    :open="!!history || publishOpen"
    :title="history ? `查看版本 v${history.version}` : '确认发布草稿'"
    @close="
      history = undefined;
      publishOpen = false;
    "
  >
    <Flex vertical gap="middle">
      <p>{{ history?.description ?? description }}</p>
      <template v-if="publishOpen">
        <Alert
          message="请确认以下变更及试算影响，发布后将应用于新的清单计算。"
          type="info"
          show-icon
        />
        <Alert
          v-for="(warning, index) in validation?.warnings"
          :key="`warning-${index}`"
          type="warning"
          :message="warning.message"
          :description="
            [warning.path, warning.sku, warning.ruleId, warning.sourceId]
              .filter(Boolean)
              .join(' · ')
          "
          show-icon
        />
      </template>
      <Checkbox v-model:checked="onlyChanges">仅显示差异</Checkbox>
      <Table
        size="small"
        :pagination="false"
        :data-source="comparison"
        :columns="[
          { title: '参数', dataIndex: 'key' },
          { title: `生效 v${active?.version}`, dataIndex: 'current' },
          {
            title: history ? `v${history.version}` : '草稿',
            dataIndex: 'target',
          },
        ]"
      />
    </Flex>
    <template #footer>
      <Button
        v-if="publishOpen"
        type="primary"
        :loading="pending === 'publish'"
        @click="publish"
      >
        确认差异并发布
      </Button>
      <Button v-else @click="history = undefined">关闭</Button>
    </template>
  </Drawer>
</template>
