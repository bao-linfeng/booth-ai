<script setup lang="ts">
import type { DesignRuleScope, DesignSupplementalRule } from './types';

import type { VbenFormSchema } from '#/adapter/form';

import { computed, shallowRef, watch } from 'vue';

import { useVbenModal } from '@vben/common-ui';

import { Button, message, Modal, Tag, Tooltip } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { useVbenVxeGrid } from '#/adapter/vxe-table';

import { useMaterialOptions } from '../material-options';
import { scopeLabels } from './options';

type RuleRow = DesignSupplementalRule & { index: number };

const props = defineProps<{ disabled: boolean }>();
const materialOptions = useMaterialOptions();
const rules = defineModel<DesignSupplementalRule[]>({ required: true });
const canEdit = computed(() => !props.disabled);
const [RulesGrid, gridApi] = useVbenVxeGrid<RuleRow>({
  gridClass: 'p-0',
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

    pagerConfig: { enabled: false },
    proxyConfig: { enabled: false },
    rowConfig: { keyField: 'index' },
    showOverflow: 'tooltip',
    toolbarConfig: { refresh: false },
  },
  tableTitle: '补充规则',
  tableTitleHelp:
    '物料按适用对象的数量计入；待核提示在布局含有适用对象时显示。',
});

watch(
  rules,
  (value) =>
    gridApi.setGridOptions({
      data: value.map((rule, index) => ({ ...rule, index })),
    }),
  { immediate: true },
);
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
    component: 'Select',
    fieldName: 'sku',
    label: '料号',
    rules: 'required',
    componentProps: () => materialOptions(),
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

const editor = shallowRef<{ index?: number }>();
const [RuleForm, formApi] = useVbenForm({
  commonConfig: { labelWidth: 176 },
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1 md:grid-cols-2',
  handleSubmit: async (values) => {
    if (!editor.value || !canEdit.value) return;
    const { index } = editor.value;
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

    const updated = [...rules.value];
    if (index === undefined) updated.push(rule);
    else updated[index] = rule;
    rules.value = updated;
    await modalApi.close();
  },
});
const [EditorModal, modalApi] = useVbenModal({
  centered: true,
  closeOnClickModal: false,
  confirmText: '确认',
  description: '修改后请保存草稿，发布后生效。',
  onConfirm: () => formApi.validateAndSubmit(),
});

async function openEditor(index?: number) {
  if (!canEdit.value) return;
  editor.value = { index };
  const schema = [...ruleFields.slice(0, 3), ...materialFields];
  const ruleTitle = index === undefined ? '新增补充规则' : '编辑补充规则';
  formApi.setState({ schema });
  modalApi.setState({
    title: ruleTitle,
    confirmDisabled: true,
  });
  modalApi.open();
  await formApi.reset();
  const rule = index === undefined ? undefined : rules.value[index];

  await formApi.setValues(
    rule ?? { kind: 'material', per: 'plan', quantity: 1 },
  );
  modalApi.setState({ confirmDisabled: false });
}
function removeRule(row: RuleRow) {
  Modal.confirm({
    title: `删除「${row.name}」？`,
    okType: 'danger',
    onOk: () => {
      if (canEdit.value)
        rules.value = rules.value.filter((_, i) => i !== row.index);
    },
  });
}
</script>
<template>
  <RulesGrid>
    <template #toolbar-actions>
      <Button
        v-if="canEdit"
        type="primary"
        :disabled="rules.length >= 80"
        @click="openEditor()"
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
            @click="openEditor(row.index)"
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
            @click="removeRule(row)"
          >
            <span class="icon-[lucide--trash-2]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
      </template>
      <template v-else>—</template>
    </template>
  </RulesGrid>

  <EditorModal class="w-200"><RuleForm /></EditorModal>
</template>
