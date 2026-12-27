<script setup lang="ts">
import type { RuleEditor } from './registry';

import type {
  DesignBomRuleVersion,
  RuleDraft,
  RuleIssue,
  RuleSystem,
  ValidationResult,
} from '#/api/core/design/bom-rules';
import type { MaterialMapping } from '#/api/core/design/promotion';

import { computed, onMounted, provide, ref, shallowRef, watch } from 'vue';

import { useAccess } from '@vben/access';
import { useVbenDrawer, VbenCheckbox } from '@vben/common-ui';
import { cloneDeep, formatDateTime } from '@vben/utils';

import {
  Alert,
  Button,
  Collapse,
  CollapsePanel,
  Flex,
  Input,
  message,
  Modal,
  Spin,
  TabPane,
  Tabs,
  Tag,
  Tooltip,
} from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { ruleApi } from '#/api/core/design/bom-rules';
import { listSelectableMaterials } from '#/api/core/design/promotion';

import {
  formatIssuePath,
  settingsRows,
  warningDifferences,
} from './comparison';
import DifferenceGrid from './DifferenceGrid.vue';
import { ruleMaterials } from './material-options';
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
const materials = shallowRef<MaterialMapping[]>([]);
provide(ruleMaterials, materials);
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
const saveErrors = ref<RuleIssue[]>([]);
const displayedErrors = computed(() => {
  if (saveErrors.value.length > 0) return saveErrors.value;
  return validation.value && !dirty.value ? validation.value.errors : [];
});
const totalWarningDifferences = computed(() =>
  (validation.value?.warnings ?? []).reduce(
    (sum, warning) => sum + warningDifferences(warning).length,
    0,
  ),
);

const comparison = computed(() => {
  if (!active.value || !settings.value) return [];
  return settingsRows(
    active.value.settings,
    history.value?.settings ?? settings.value,
    props.editor.labels,
    props.editor.arrayItemKey,
  ).filter((row) => !onlyChanges.value || row.changed);
});
const [Drawer, drawerApi] = useVbenDrawer({
  destroyOnClose: true,
  onOpenChange(open) {
    if (!open) {
      history.value = undefined;
      publishOpen.value = false;
    }
  },
});
watch(
  () => !!history.value || publishOpen.value,
  (open) => {
    if (open) drawerApi.open();
    else void drawerApi.close();
  },
);
const [ComparisonGrid, gridApi] = useVbenVxeGrid({
  gridClass: 'p-0',
  gridOptions: {
    align: 'left',
    showOverflow: false,
    pagerConfig: { enabled: false },
    proxyConfig: { enabled: false },
    toolbarConfig: { refresh: false },
  },
});
watch(
  [comparison, history, active],
  ([data]) => {
    gridApi.setGridOptions({
      data,
      columns: [
        { title: '参数', field: 'key', minWidth: 160 },
        {
          title: `生效 v${active.value?.version}`,
          field: 'current',
          minWidth: 160,
        },
        {
          title: history.value ? `v${history.value.version}` : '草稿',
          field: 'target',
          minWidth: 160,
        },
      ],
    });
  },
  { immediate: true },
);
const summary = computed(() => props.editor.summaries(settings.value));
const writing = computed(() =>
  ['publish', 'replace', 'save'].includes(pending.value),
);
defineExpose({ dirty, writing });
function issueMeta(issue: RuleIssue) {
  return [
    formatIssuePath(
      issue.path,
      props.editor.labels,
      settings.value,
      props.editor.arrayItemKey,
    ),
    issue.sku,
    issue.ruleId,
    issue.sourceId,
  ]
    .filter(Boolean)
    .join(' · ');
}
function issueTab(issue: RuleIssue) {
  if (!issue.path) return undefined;
  const target = props.editor.resolvePathTab?.(issue.path);
  return target && target in props.editor.sections ? target : undefined;
}
function jumpToTab(target: string) {
  publishOpen.value = false;
  history.value = undefined;
  tab.value = target;
}

function extractErrorIssues(error: unknown): RuleIssue[] {
  const raw = (
    error as {
      response?: { data?: { error?: { details?: { errors?: unknown } } } };
    }
  )?.response?.data?.error?.details?.errors;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is RuleIssue =>
      item !== null &&
      typeof item === 'object' &&
      typeof item.message === 'string',
  );
}
async function perform(
  action: string,
  fn: () => Promise<void>,
  onError?: (error: unknown) => void,
) {
  if (pending.value) return;
  pending.value = action;
  try {
    await fn();
  } catch (error) {
    onError?.(error);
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
  saveErrors.value = [];
  history.value = undefined;
  publishOpen.value = false;
}
function load() {
  return perform('load', async () => {
    const [version, saved, catalog] = await Promise.all([
      api.current(),
      api.draft(),
      canEdit.value
        ? listSelectableMaterials(props.system.id).catch(() => {
            message.warning('物料档案加载失败，请重新加载后选料');
            return [];
          })
        : [],
    ]);
    materials.value = catalog;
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
  saveErrors.value = [];
  void perform(
    'save',
    async () => {
      accept(await api.save(body));
      message.success('草稿已保存，发布后生效');
    },
    (error) => {
      saveErrors.value = extractErrorIssues(error);
    },
  );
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
        <Alert
          v-for="(error, index) in displayedErrors"
          :key="`error-${index}`"
          type="error"
          :message="error.message"
          :description="issueMeta(error) || undefined"
          show-icon
        >
          <template v-if="issueTab(error)" #action>
            <Button
              type="link"
              size="small"
              @click="jumpToTab(issueTab(error)!)"
            >
              前往「{{ editor.sections[issueTab(error)!] }}」
            </Button>
          </template>
        </Alert>
        <template v-if="validation && !dirty">
          <Alert
            v-for="(warning, index) in validation.warnings"
            :key="`warning-${index}`"
            type="warning"
            :message="warning.message"
            show-icon
          >
            <template v-if="issueTab(warning)" #action>
              <Button
                type="link"
                size="small"
                @click="jumpToTab(issueTab(warning)!)"
              >
                前往「{{ editor.sections[issueTab(warning)!] }}」
              </Button>
            </template>
            <template
              v-if="
                issueMeta(warning) || warningDifferences(warning).length > 0
              "
              #description
            >
              <Flex vertical gap="small">
                <span v-if="issueMeta(warning)">{{ issueMeta(warning) }}</span>
                <Collapse
                  v-if="warningDifferences(warning).length > 0"
                  size="small"
                >
                  <CollapsePanel
                    key="diff"
                    :header="`查看变更明细（${warningDifferences(warning).length} 项）`"
                  >
                    <DifferenceGrid :rows="warningDifferences(warning)" />
                  </CollapsePanel>
                </Collapse>
              </Flex>
            </template>
          </Alert>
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
    class="w-[760px] max-w-full"
    :title="history ? `查看版本 v${history.version}` : '确认发布草稿'"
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
          :key="`publish-warning-${index}`"
          type="warning"
          :message="warning.message"
          show-icon
        >
          <template v-if="issueTab(warning)" #action>
            <Button
              type="link"
              size="small"
              @click="jumpToTab(issueTab(warning)!)"
            >
              前往「{{ editor.sections[issueTab(warning)!] }}」
            </Button>
          </template>
          <template
            v-if="issueMeta(warning) || warningDifferences(warning).length > 0"
            #description
          >
            <Flex vertical gap="small">
              <span v-if="issueMeta(warning)">{{ issueMeta(warning) }}</span>
              <Collapse
                v-if="warningDifferences(warning).length > 0"
                size="small"
                :default-active-key="
                  totalWarningDifferences <= 20 ? ['diff'] : []
                "
              >
                <CollapsePanel
                  key="diff"
                  :header="`查看变更明细（${warningDifferences(warning).length} 项）`"
                >
                  <DifferenceGrid :rows="warningDifferences(warning)" />
                </CollapsePanel>
              </Collapse>
            </Flex>
          </template>
        </Alert>
      </template>
      <ComparisonGrid>
        <template #toolbar-actions>
          <VbenCheckbox v-model="onlyChanges"> 仅显示差异 </VbenCheckbox>
        </template>
      </ComparisonGrid>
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
