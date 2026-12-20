<script setup lang="ts">
import type { VbenFormSchema } from '#/adapter/form';
import type {
  DesignBomRuleSettings,
  DesignBomRuleVersion,
  DesignRuleScope,
  DesignSupplementalRule,
} from '#/api/core/design/bom-rules';

import { computed, onMounted, ref, shallowRef, watch } from 'vue';

import { useAccess } from '@vben/access';
import { Page, useVbenModal } from '@vben/common-ui';
import { formatDateTime } from '@vben/utils';

import {
  Alert,
  Button,
  Card,
  Descriptions,
  DescriptionsItem,
  Flex,
  message,
  Modal,
  Space,
  Tag,
  Tooltip,
  TypographyText,
} from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  getDesignBomRulesApi,
  updateDesignBomRulesApi,
} from '#/api/core/design/bom-rules';

import { parameters, scopeLabels } from './options';

type RuleRow = DesignSupplementalRule & { index: number };

const writePermission = 'design-bom-rules.write';
const { hasAccessByCodes } = useAccess();
const canEdit = computed(() => hasAccessByCodes([writePermission]));
const current = shallowRef<DesignBomRuleVersion>();
const loading = ref(true);
const loadFailed = ref(false);
const saving = ref(false);
const actionsDisabled = computed(
  () => !current.value || loading.value || loadFailed.value || saving.value,
);

async function load() {
  if (saving.value) return;
  loading.value = true;
  loadFailed.value = false;
  try {
    current.value = await getDesignBomRulesApi();
  } catch {
    loadFailed.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(load);

const [RulesGrid, gridApi] = useVbenVxeGrid<RuleRow>({
  gridOptions: {
    columns: [
      { align: 'left', field: 'name', minWidth: 200, title: '名称 / 待核内容' },
      { field: 'kind', slots: { default: 'kind' }, title: '类型', width: 100 },
      {
        field: 'per',
        slots: { default: 'scope' },
        title: '适用对象',
        width: 110,
      },
      {
        align: 'left',
        minWidth: 180,
        slots: { default: 'material' },
        title: '料号与规格',
      },
      { slots: { default: 'quantity' }, title: '每个对象的用量', width: 138 },
      {
        fixed: 'right',
        slots: { default: 'actions' },
        title: '操作',
        width: 118,
      },
    ],
    loading: true,
    pagerConfig: { enabled: false },
    proxyConfig: { enabled: false },
    rowConfig: { keyField: 'index' },
    showOverflow: 'tooltip',
    toolbarConfig: { refresh: { queryMethod: load } },
  },
  tableTitle: '补充规则',
  tableTitleHelp:
    '物料按适用对象的数量计入；待核提示在布局含有适用对象时显示。',
});

watch(loading, (value) => gridApi.setGridOptions({ loading: value }));

watch(current, (value) => {
  gridApi.setGridOptions({
    data:
      value?.settings.rules.map((rule, index) => ({ ...rule, index })) ?? [],
  });
});

async function publish(
  base: DesignBomRuleVersion,
  settings: DesignBomRuleSettings,
) {
  saving.value = true;
  try {
    current.value = await updateDesignBomRulesApi(base.version, settings);
    message.success(`规则 v${current.value.version} 已生效`);
  } finally {
    saving.value = false;
  }
}

const ruleFields = [
  {
    component: 'Select',
    fieldName: 'kind',
    label: '规则类型',
    rules: 'selectRequired',
    componentProps: {
      options: [
        { label: '补充物料', value: 'material' },
        { label: '待核提示', value: 'review' },
      ],
    },
  },
  {
    component: 'Select',
    fieldName: 'per',
    label: '适用对象',
    rules: 'selectRequired',
    componentProps: {
      options: Object.entries(scopeLabels).map(([value, label]) => ({
        label,
        value,
      })),
    },
  },
  {
    component: 'Input',
    fieldName: 'name',
    label: '名称 / 待核内容',
    rules: 'required',
    formItemClass: 'md:col-span-2',
    componentProps: { maxlength: 200 },
  },
  {
    component: 'Input',
    fieldName: 'sku',
    label: '料号',
    rules: 'required',
    componentProps: { maxlength: 64 },
  },
  {
    component: 'Input',
    fieldName: 'spec',
    label: '规格',
    componentProps: { maxlength: 120 },
  },
  {
    component: 'InputNumber',
    fieldName: 'quantity',
    label: '每个对象的用量',
    rules: 'required',
    componentProps: { min: 1, max: 1000, precision: 0, class: 'w-full' },
  },
  {
    component: 'Input',
    fieldName: 'unit',
    label: '单位',
    rules: 'required',
    componentProps: { maxlength: 12, placeholder: '如：件、套' },
  },
] satisfies VbenFormSchema[];

const materialFields = ruleFields.slice(3).map((field): VbenFormSchema => ({
  ...field,
  dependencies: {
    resolve: ({ values }: { values: Readonly<{ kind?: unknown }> }) => ({
      show: values.kind === 'material',
    }),
    triggerFields: ['kind'],
  },
}));

const editor = shallowRef<{
  base: DesignBomRuleVersion;
  mode: 'parameters' | 'rule';
  index?: number;
}>();
const [RuleForm, formApi] = useVbenForm({
  commonConfig: { labelWidth: 176 },
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1 md:grid-cols-2',
  handleSubmit: async (values) => {
    if (!editor.value || saving.value) return;
    const { base, mode, index } = editor.value;
    const settings = { ...base.settings };
    if (mode === 'parameters') {
      for (const { key } of parameters) settings[key] = Number(values[key]);
      if (settings.archOutsideGraphicMm < settings.archInsideGraphicMm) {
        message.error('弧形框外侧画面展开长不得小于内侧');
        return;
      }
    } else {
      const name = String(values.name).trim();
      const per = values.per as DesignRuleScope;
      const rule: DesignSupplementalRule =
        values.kind === 'review'
          ? { kind: 'review', name, per }
          : {
              kind: 'material',
              name,
              per,
              sku: String(values.sku).trim(),
              spec: String(values.spec ?? '').trim(),
              quantity: Number(values.quantity),
              unit: String(values.unit).trim(),
            };
      if (!name || (rule.kind === 'material' && (!rule.sku || !rule.unit))) {
        message.error('名称、料号和单位不能只包含空格');
        return;
      }
      settings.rules = [...settings.rules];
      if (index === undefined) settings.rules.push(rule);
      else settings.rules[index] = rule;
    }
    modalApi.lock();
    try {
      await publish(base, settings);
      await modalApi.close();
    } catch {
      // The request interceptor displays the validation or version conflict message.
    } finally {
      modalApi.unlock();
    }
  },
});

const [EditorModal, modalApi] = useVbenModal({
  centered: true,
  closeOnClickModal: false,
  confirmText: '保存并生效',
  description: '保存后立即对新计算生效。',
  onConfirm: () => formApi.validateAndSubmit(),
});

async function openEditor(mode: 'parameters' | 'rule', index?: number) {
  const base = current.value;
  if (!base || !canEdit.value || actionsDisabled.value) return;
  editor.value = { base, mode, index };
  const schema =
    mode === 'parameters'
      ? parameters.map(({ key, label, max, min, precision }) => ({
          component: 'InputNumber' as const,
          fieldName: key,
          label: `${label}（mm）`,
          rules: 'required',
          componentProps: { class: 'w-full', max, min, precision },
        }))
      : [...ruleFields.slice(0, 3), ...materialFields];
  const ruleTitle = index === undefined ? '新增补充规则' : '编辑补充规则';
  formApi.setState({ schema });
  modalApi.setState({
    title: mode === 'parameters' ? '编辑算量参数' : ruleTitle,
    confirmDisabled: true,
  });
  modalApi.open();
  await formApi.reset();
  const rule = index === undefined ? undefined : base.settings.rules[index];
  const values =
    mode === 'parameters'
      ? Object.fromEntries(
          parameters.map(({ key }) => [key, base.settings[key]]),
        )
      : (rule ?? { kind: 'material', per: 'plan', quantity: 1 });
  await formApi.setValues(values);
  modalApi.setState({ confirmDisabled: false });
}

function removeRule(row: RuleRow) {
  const base = current.value;
  if (!base || !canEdit.value) return;
  Modal.confirm({
    title: `删除「${row.name}」？`,
    content: '确认后立即对新计算生效，已保存的设计清单保留原结果。',
    cancelText: '取消',
    okText: '删除并生效',
    okType: 'danger',
    onOk: () =>
      publish(base, {
        ...base.settings,
        rules: base.settings.rules.filter((_, index) => index !== row.index),
      }),
  });
}
</script>

<template>
  <Page auto-content-height>
    <Flex vertical gap="middle">
      <Alert
        v-if="loadFailed"
        show-icon
        type="error"
        message="无法读取最新规则。请使用表格工具栏刷新后重试。"
      />

      <Card
        v-if="current || loading"
        size="small"
        :loading="loading && !current"
      >
        <template #title>
          <Space>
            算量参数
            <Tag v-if="current" color="success">
              {{ `生效版本 v${current.version}` }}
            </Tag>
          </Space>
        </template>
        <template v-if="canEdit && current" #extra>
          <Button
            size="small"
            :disabled="actionsDisabled"
            @click="openEditor('parameters')"
          >
            编辑参数
          </Button>
        </template>
        <Flex v-if="current" vertical gap="small">
          <TypographyText type="secondary">
            {{ formatDateTime(current.createdAt) }} 生效 ·
            预览、草稿导出和新保存的设计清单使用此版本。
          </TypographyText>
          <Descriptions size="small" layout="vertical" :colon="false">
            <DescriptionsItem
              v-for="{ key, label } in parameters"
              :key="key"
              :label="label"
            >
              {{ current.settings[key] }} mm
            </DescriptionsItem>
          </Descriptions>
          <TypographyText type="secondary">
            标准框按 496 mm 模数拆分，连接按 62 mm
            孔距判定；这些结构规则由服务端实现。已保存的历史清单保留原结果。
          </TypographyText>
        </Flex>
      </Card>

      <RulesGrid>
        <template #toolbar-actions>
          <Button
            v-if="canEdit"
            type="primary"
            :disabled="
              actionsDisabled || (current?.settings.rules.length ?? 0) >= 80
            "
            @click="openEditor('rule')"
          >
            新增规则
          </Button>
        </template>
        <template #kind="{ row }">
          <Tag :color="row.kind === 'review' ? 'orange' : 'blue'">
            {{ row.kind === 'review' ? '待核提示' : '补充物料' }}
          </Tag>
        </template>
        <template #scope="{ row }">
          {{ scopeLabels[row.per] }}
        </template>
        <template #material="{ row }">
          {{
            row.kind === 'material'
              ? [row.sku, row.spec].filter(Boolean).join(' · ')
              : '—'
          }}
        </template>
        <template #quantity="{ row }">
          {{ row.kind === 'material' ? `${row.quantity} ${row.unit}` : '—' }}
        </template>
        <template #actions="{ row }">
          <template v-if="canEdit">
            <Tooltip title="编辑">
              <Button
                aria-label="编辑"
                size="small"
                type="link"
                :disabled="actionsDisabled"
                @click="openEditor('rule', row.index)"
              >
                <span class="icon-[lucide--pencil]" aria-hidden="true"></span>
              </Button>
            </Tooltip>
            <Tooltip title="删除">
              <Button
                aria-label="删除"
                danger
                size="small"
                type="link"
                :disabled="actionsDisabled"
                @click="removeRule(row)"
              >
                <span class="icon-[lucide--trash-2]" aria-hidden="true"></span>
              </Button>
            </Tooltip>
          </template>
          <template v-else>—</template>
        </template>
      </RulesGrid>
    </Flex>

    <EditorModal class="w-200">
      <RuleForm />
    </EditorModal>
  </Page>
</template>
