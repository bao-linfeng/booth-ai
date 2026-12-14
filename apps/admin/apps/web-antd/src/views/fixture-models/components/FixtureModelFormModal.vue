<script setup lang="ts">
import type {
  CreateFixtureModelInput,
  FixtureModel,
  UpdateFixtureModelInput,
} from '#/api/core/fixture-models';

import { ref } from 'vue';

import { useVbenModal } from '@vben/common-ui';

import { message } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import {
  createFixtureModelApi,
  updateFixtureModelApi,
} from '#/api/core/fixture-models';

const emit = defineEmits<{ reload: [] }>();

const editing = ref<FixtureModel | null>(null);
const ready = ref(false);
const submitting = ref(false);

const [Form, formApi] = useVbenForm({
  commonConfig: { labelWidth: 90 },
  wrapperClass: 'grid-cols-1 md:grid-cols-2',
  showDefaultActions: false,
  handleSubmit: async (values) => {
    if (!ready.value || submitting.value) return;
    submitting.value = true;
    modalApi.lock();
    try {
      if (editing.value) {
        const input: UpdateFixtureModelInput = {
          name: values.name as string,
          widthMm: values.widthMm as number,
          depthMm: values.depthMm as number,
          heightMm: values.heightMm as number,
          publisher: (values.publisher as string) || null,
          license: (values.license as string) || null,
          sku: (values.sku as string) || null,
          sortOrder: values.sortOrder as number | undefined,
          expectedRevision: editing.value.revision,
        };
        await updateFixtureModelApi(editing.value.id, input);
      } else {
        const input: CreateFixtureModelInput = {
          id: values.id as string,
          groupName: values.groupName as '公司展具' | '通用展具',
          kind: values.kind as CreateFixtureModelInput['kind'],
          name: values.name as string,
          widthMm: values.widthMm as number,
          depthMm: values.depthMm as number,
          heightMm: values.heightMm as number,
          publisher: (values.publisher as string) || undefined,
          license: (values.license as string) || undefined,
          sku: (values.sku as string) || undefined,
        };
        await createFixtureModelApi(input);
      }
      message.success(editing.value ? '已更新展具型号' : '已新建展具型号');
      emit('reload');
      await modalApi.close();
    } catch {
      message.error('保存失败，请检查参数或稍后重试');
    } finally {
      submitting.value = false;
      modalApi.unlock();
    }
  },
  schema: [
    {
      component: 'Input',
      fieldName: 'id',
      label: '型号 ID',
      rules: 'required',
      componentProps: {
        placeholder: '小写字母/数字/连字符，如 ph-round-white',
      },
    },
    {
      component: 'Select',
      fieldName: 'groupName',
      label: '分组',
      rules: 'selectRequired',
      componentProps: {
        options: [
          { label: '通用展具', value: '通用展具' },
          { label: '公司展具', value: '公司展具' },
        ],
      },
    },
    {
      component: 'Select',
      fieldName: 'kind',
      label: '类别',
      rules: 'selectRequired',
      componentProps: {
        options: [
          { label: '接待台', value: 'counter' },
          { label: '展示柜', value: 'display' },
          { label: '洽谈桌椅', value: 'meeting' },
          { label: '通用家具', value: 'other' },
        ],
      },
    },
    {
      component: 'Input',
      fieldName: 'name',
      label: '名称',
      rules: 'required',
      componentProps: { placeholder: '展具型号名称' },
    },
    {
      component: 'InputNumber',
      fieldName: 'widthMm',
      label: '宽度(mm)',
      rules: 'required',
      componentProps: { min: 1, max: 24_000, placeholder: '宽度' },
    },
    {
      component: 'InputNumber',
      fieldName: 'depthMm',
      label: '深度(mm)',
      rules: 'required',
      componentProps: { min: 1, max: 24_000, placeholder: '深度' },
    },
    {
      component: 'InputNumber',
      fieldName: 'heightMm',
      label: '高度(mm)',
      rules: 'required',
      componentProps: { min: 1, max: 6000, placeholder: '高度' },
    },
    {
      component: 'Input',
      fieldName: 'publisher',
      label: '版权方',
      componentProps: { placeholder: '可选，如 Poly Haven' },
    },
    {
      component: 'Input',
      fieldName: 'license',
      label: '许可证',
      componentProps: { placeholder: '可选，如 CC0' },
    },
    {
      component: 'Input',
      fieldName: 'sku',
      label: 'SKU',
      componentProps: { placeholder: '可选，料号' },
    },
    {
      component: 'InputNumber',
      fieldName: 'sortOrder',
      label: '排序',
      componentProps: { min: 0, placeholder: '0' },
    },
  ],
});

const [Modal, modalApi] = useVbenModal({
  onConfirm: async () => {
    await formApi.validateAndSubmitForm();
  },
});

function open(record?: FixtureModel) {
  editing.value = record ?? null;
  ready.value = false;
  modalApi.setState({
    title: record ? `编辑：${record.name}` : '新建展具型号',
  });
  modalApi.open();
  void formApi.resetForm().then(async () => {
    if (record) {
      await formApi.setValues({
        id: record.id,
        groupName: record.groupName,
        kind: record.kind,
        name: record.name,
        widthMm: record.widthMm,
        depthMm: record.depthMm,
        heightMm: record.heightMm,
        publisher: record.publisher ?? '',
        license: record.license ?? '',
        sku: record.sku ?? '',
        sortOrder: record.sortOrder,
      });
      await formApi.updateSchema([
        { fieldName: 'id', componentProps: { disabled: true } },
        {
          fieldName: 'groupName',
          componentProps: {
            disabled: true,
            options: [{ label: record.groupName, value: record.groupName }],
          },
        },
      ]);
    } else {
      await formApi.updateSchema([
        { fieldName: 'id', componentProps: { disabled: false } },
        {
          fieldName: 'groupName',
          componentProps: {
            disabled: false,
            options: [
              { label: '通用展具', value: '通用展具' },
              { label: '公司展具', value: '公司展具' },
            ],
          },
        },
      ]);
    }
    ready.value = true;
  });
}

defineExpose({ open });
</script>

<template>
  <Modal>
    <Form />
  </Modal>
</template>
