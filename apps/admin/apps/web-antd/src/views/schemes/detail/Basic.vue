<script setup lang="ts">
import type { CreateSchemeInput, SchemeRecord } from '#/api/core/schemes';

import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router';

import { useAccess } from '@vben/access';

import { Alert, Button, message, Modal, Spin } from 'ant-design-vue';

import { useVbenForm, z } from '#/adapter/form';
import {
  createSchemeApi,
  getSchemeOptionsApi,
  updateSchemeApi,
} from '#/api/core/schemes';

import { changedFields, prepareSchemeUpdate, snapshot } from '../scheme-update';

const props = defineProps<{ scheme?: SchemeRecord }>();
const emit = defineEmits<{
  created: [code: string];
  refresh: [];
  dirty: [dirty: boolean];
}>();
const { hasAccessByCodes } = useAccess();
const editable = computed(() =>
  hasAccessByCodes([props.scheme ? 'schemes.update' : 'schemes.create']),
);
const original = shallowRef(props.scheme);
const dirty = ref(false);
const saving = ref(false);
const loading = ref(true);
const failed = ref(false);
const created = ref(false);
const conflict = ref(false);
watch(dirty, (value) => emit('dirty', value));
const [SchemeForm, schemeApi] = useVbenForm({
  commonConfig: { disabled: !editable.value },
  handleValuesChange(values) {
    if (!loading.value && !created.value)
      dirty.value =
        Boolean(!original.value && values.code) ||
        changedFields(values, original.value ?? {}).length > 0;
  },
  handleSubmit: async (values: Record<string, any>) => {
    if (saving.value || loading.value || !editable.value || created.value)
      return;
    saving.value = true;
    try {
      const detail = original.value;
      if (detail) {
        const payload = await prepareSchemeUpdate(
          values,
          snapshot(detail),
          detail.editRevision,
          props.scheme?.publishStatus === 'published',
        );
        if (!payload) return;
        const result = await updateSchemeApi(detail.code, payload);
        await fill(result);
        message.success('基础信息已保存');
        saving.value = false;
        emit('refresh');
      } else {
        const payload: CreateSchemeInput = {
          code: values.code,
          name: values.name,
          source: values.source,
          parentCode: values.parentCode,
          description: values.description,
          notes: values.notes,
          lengthMm: values.lengthMm,
          widthMm: values.widthMm,
          heightMm: values.heightMm,
          areaM2: values.areaM2,
          openingCount: values.openingCount,
          productSystemId: values.productSystemId,
          styleId: values.styleId,
          industryIds: values.industryIds || [],
          budgetTierId: values.budgetTierId,
          keywords: values.keywords || [],
          zoneIds: values.zoneIds || [],
          featureIds: values.featureIds || [],
        };

        const result = await createSchemeApi(payload);
        created.value = true;
        dirty.value = false;
        message.success('草稿已保存，请根据概览提示完善信息并补齐方案资源');
        emit('created', result.code);
      }
    } catch (error) {
      const err = error as {
        response?: { status?: number };
        status?: number;
        code?: string;
      };
      if (
        err.response?.status === 409 ||
        err.status === 409 ||
        err.code === '409'
      ) {
        conflict.value = true;
        message.error(
          original.value
            ? '方案已变更，已保留当前输入'
            : '创建冲突，请检查方案编号',
        );
      } else message.error('方案保存失败，请重试');
    } finally {
      saving.value = false;
    }
  },
  schema: [
    {
      component: 'Input',
      fieldName: 'code',
      label: '方案编号',
      rules: z.string().trim().min(1, '请填写此项'),
      componentProps: {
        placeholder: '请输入',
        disabled: Boolean(props.scheme),
      },
    },
    {
      component: 'Input',
      fieldName: 'name',
      label: '方案名称',
      rules: z.string().trim().min(1, '请填写此项'),
      componentProps: { placeholder: '请输入' },
    },
    {
      component: 'Input',
      fieldName: 'source',
      label: '来源',
      componentProps: { placeholder: '请输入' },
    },
    {
      component: 'Input',
      fieldName: 'parentCode',
      label: '母方案编号',
      componentProps: { placeholder: '请输入' },
    },
    {
      component: 'InputNumber',
      fieldName: 'lengthMm',
      label: '长(mm)',
      componentProps: { min: 1, precision: 0, class: 'w-full' },
    },
    {
      component: 'InputNumber',
      fieldName: 'widthMm',
      label: '宽(mm)',
      componentProps: { min: 1, precision: 0, class: 'w-full' },
    },
    {
      component: 'InputNumber',
      fieldName: 'heightMm',
      label: '高(mm)',
      componentProps: { min: 1, precision: 0, class: 'w-full' },
    },
    {
      component: 'InputNumber',
      fieldName: 'areaM2',
      label: '面积(m²)',
      componentProps: { min: 0, class: 'w-full', disabled: true },
      dependencies: {
        triggerFields: ['lengthMm', 'widthMm'],
        trigger: (values, formApi) => {
          const l = values.lengthMm || 0;
          const w = values.widthMm || 0;
          if (l && w) {
            formApi.setValues({
              areaM2: Number(((l * w) / 1_000_000).toFixed(6)),
            });
          } else {
            formApi.setValues({ areaM2: null });
          }
        },
      },
    },
    {
      component: 'Select',
      fieldName: 'productSystemId',
      label: '产品体系',
      componentProps: {
        allowClear: true,
        placeholder: '请选择',
        options: [],
        class: 'w-full',
      },
    },
    {
      component: 'Select',
      fieldName: 'styleId',
      label: '风格',
      componentProps: {
        allowClear: true,
        placeholder: '请选择',
        options: [],
        class: 'w-full',
      },
    },
    {
      component: 'Select',
      fieldName: 'industryIds',
      label: '适用行业',
      componentProps: {
        allowClear: true,
        placeholder: '请选择',
        mode: 'multiple',
        options: [],
        class: 'w-full',
      },
    },
    {
      component: 'Select',
      fieldName: 'budgetTierId',
      label: '预算档位',
      componentProps: {
        allowClear: true,
        placeholder: '请选择',
        options: [],
        class: 'w-full',
      },
    },
    {
      component: 'Select',
      fieldName: 'openingCount',
      label: '开口面数',
      componentProps: {
        allowClear: true,
        placeholder: '请选择',
        options: [],
        class: 'w-full',
      },
    },
    {
      component: 'Select',
      fieldName: 'zoneIds',
      label: '功能分区',
      componentProps: {
        allowClear: true,
        placeholder: '请选择',
        mode: 'multiple',
        options: [],
        class: 'w-full',
      },
    },
    {
      component: 'Select',
      fieldName: 'featureIds',
      label: '关键特征',
      componentProps: {
        allowClear: true,
        placeholder: '请选择',
        mode: 'multiple',
        options: [],
        class: 'w-full',
      },
    },
    {
      component: 'Select',
      fieldName: 'keywords',
      label: '关键词',
      componentProps: {
        placeholder: '请输入后回车',
        mode: 'tags',
        options: [],
        class: 'w-full',
      },
    },
    {
      component: 'Textarea',
      fieldName: 'description',
      label: '一句话描述',
      formItemClass: 'sm:col-span-2',
      componentProps: { placeholder: '请输入描述', rows: 2 },
    },
    {
      component: 'Textarea',
      fieldName: 'notes',
      label: '备注',
      formItemClass: 'sm:col-span-2',
      componentProps: { placeholder: '请输入备注', rows: 3 },
    },
  ],
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1 sm:grid-cols-2',
});

async function loadOptions() {
  try {
    const res = await getSchemeOptionsApi();
    if (res) {
      const formatOpts = (
        arr: undefined | { id: string; label: string; itemValue: string }[],
      ) => (arr || []).map((t) => ({ label: t.label, value: t.id }));
      schemeApi.updateSchema([
        {
          fieldName: 'styleId',
          componentProps: { options: formatOpts(res.style) },
        },
        {
          fieldName: 'industryIds',
          componentProps: { options: formatOpts(res.industry) },
        },
        {
          fieldName: 'productSystemId',
          componentProps: { options: formatOpts(res.product_system) },
        },
        {
          fieldName: 'budgetTierId',
          componentProps: { options: formatOpts(res.budget_tier) },
        },
        {
          fieldName: 'openingCount',
          componentProps: {
            options: (res.opening_count || []).map((t) => ({
              label: t.label,
              value: Number(t.itemValue),
            })),
          },
        },
        {
          fieldName: 'zoneIds',
          componentProps: { options: formatOpts(res.functional_zone) },
        },
        {
          fieldName: 'featureIds',
          componentProps: { options: formatOpts(res.key_feature) },
        },
      ]);
    }
  } catch {
    message.error('方案字典加载失败，请重试');
    failed.value = true;
  }
}

async function fill(detail?: SchemeRecord) {
  loading.value = true;
  original.value = detail;
  if (detail)
    await schemeApi.setValues(
      {
        ...detail,
        areaM2: detail.areaM2 === null ? null : Number(detail.areaM2),
      },
      true,
      false,
    );
  dirty.value = false;
  conflict.value = false;
  loading.value = false;
}

async function initialize() {
  loading.value = true;
  failed.value = false;
  await loadOptions();
  if (dirty.value) {
    loading.value = false;
  } else {
    await fill(props.scheme);
  }
}
watch(
  () => props.scheme,
  (detail) => {
    if (!loading.value && !saving.value && !dirty.value) void fill(detail);
  },
);

function canLeave() {
  if (saving.value && !created.value) return false;
  if (!dirty.value) return true;
  return new Promise<boolean>((resolve) =>
    Modal.confirm({
      title: '放弃未保存的方案信息？',
      okText: '放弃修改',
      cancelText: '继续编辑',
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    }),
  );
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (dirty.value) {
    event.preventDefault();
    event.returnValue = true;
  }
}
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload);
  void initialize();
});
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload));
onBeforeRouteLeave(canLeave);
onBeforeRouteUpdate(
  (to, from) => to.params.code === from.params.code || canLeave(),
);
defineExpose({ canLeave });
</script>

<template>
  <Spin :spinning="loading">
    <Alert v-if="failed" type="error" message="方案字典加载失败">
      <template #action><Button @click="initialize">重试</Button></template>
    </Alert>
    <Alert
      v-if="conflict && scheme"
      type="warning"
      message="方案已变更，已保留输入。请复制修改内容后重新打开方案，核对最新版本再保存。"
    />
    <p class="text-muted-foreground mb-4">
      长、宽、高以毫米为单位，面积（m²）= 长 × 宽 ÷ 1,000,000。
    </p>
    <div :inert="loading || saving || created || !editable"><SchemeForm /></div>
    <div v-if="editable" class="flex justify-end">
      <Button
        type="primary"
        :loading="saving"
        :disabled="loading || created"
        @click="schemeApi.validateAndSubmitForm()"
      >
        {{ scheme ? '保存基础信息' : '保存草稿' }}
      </Button>
    </div>
  </Spin>
</template>
