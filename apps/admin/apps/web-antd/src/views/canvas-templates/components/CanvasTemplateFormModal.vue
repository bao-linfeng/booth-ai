<script setup lang="ts">
import type {
  CanvasTemplate,
  CreateTemplateInput,
  UpdateTemplateInput,
} from '#/api/core/canvas-templates';

import { ref } from 'vue';

import { useVbenModal } from '@vben/common-ui';

import { message, Tag } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import {
  createCanvasTemplateApi,
  getCanvasTemplateApi,
  updateCanvasTemplateApi,
} from '#/api/core/canvas-templates';

const emit = defineEmits<{ reload: [] }>();

const editing = ref<CanvasTemplate | null>(null);
const submitting = ref(false);
let openSequence = 0;

const [Form, formApi] = useVbenForm({
  wrapperClass: 'grid-cols-1 md:grid-cols-2',
  showDefaultActions: false,
  handleSubmit: async (values) => {
    const seq = openSequence;
    submitting.value = true;
    modalApi.setState({ confirmLoading: true });
    try {
      if (editing.value) {
        const input: UpdateTemplateInput = {
          name: values.name as string,
          description: values.description as string | undefined,
          paper: values.paper as string,
          ink: values.ink as string,
          accent: values.accent as string,
          marks: values.marks as string,
          sortOrder: values.sortOrder as number | undefined,
          expectedRevision: editing.value.revision,
        };
        await updateCanvasTemplateApi(editing.value.id, input);
      } else {
        const input: CreateTemplateInput = {
          key: values.key as string,
          name: values.name as string,
          description: values.description as string | undefined,
          paper: values.paper as string,
          ink: values.ink as string,
          accent: values.accent as string,
          marks: values.marks as string,
          sortOrder: values.sortOrder as number | undefined,
        };
        await createCanvasTemplateApi(input);
      }
      if (seq !== openSequence) return;
      message.success(editing.value ? '模板已更新' : '已创建模板');
      emit('reload');
      modalApi.close();
    } catch {
      message.error('保存失败，请检查参数或稍后重试');
    } finally {
      submitting.value = false;
      modalApi.setState({ confirmLoading: false });
    }
  },
  schema: [
    {
      component: 'Input',
      fieldName: 'key',
      label: 'Key（唯一标识）',
      rules: 'required',
      componentProps: {
        placeholder: '小写字母、数字、连字符，如 coast',
        maxlength: 60,
      },
    },
    {
      component: 'InputNumber',
      fieldName: 'sortOrder',
      label: '排序',
      componentProps: { min: 0, max: 9999, placeholder: '0', class: 'w-full' },
    },
    {
      component: 'Input',
      fieldName: 'name',
      label: '模板名称',
      rules: 'required',
      formItemClass: 'md:col-span-2',
      componentProps: { placeholder: '极简杂志', maxlength: 60 },
    },
    {
      component: 'Input',
      fieldName: 'description',
      label: '描述',
      formItemClass: 'md:col-span-2',
      componentProps: { placeholder: '留白 · 细线', maxlength: 120 },
    },
    {
      component: 'Input',
      fieldName: 'paper',
      label: '底色（paper）',
      rules: 'required',
      componentProps: { placeholder: '#F3F0E7', maxlength: 7 },
    },
    {
      component: 'Input',
      fieldName: 'ink',
      label: '墨色（ink）',
      rules: 'required',
      componentProps: { placeholder: '#102D37', maxlength: 7 },
    },
    {
      component: 'Input',
      fieldName: 'accent',
      label: '强调色（accent）',
      rules: 'required',
      componentProps: { placeholder: '#72C6AF', maxlength: 7 },
    },
    {
      component: 'Input',
      fieldName: 'marks',
      label: '标记色（marks）',
      rules: 'required',
      componentProps: { placeholder: '#62938F', maxlength: 7 },
    },
  ],
});

const [Modal, modalApi] = useVbenModal({
  onConfirm: () => {
    if (!submitting.value) formApi.validateAndSubmitForm();
  },
  onCancel: () => {
    if (!submitting.value) modalApi.close();
  },
  onClosed: () => {
    if (!submitting.value) openSequence++;
  },
});

async function open(row?: CanvasTemplate) {
  const seq = ++openSequence;
  editing.value = row ?? null;
  modalApi.setState({
    title: row ? '编辑画面模板' : '新建画面模板',
    confirmDisabled: true,
  });
  modalApi.open();
  await formApi.resetForm();
  const detail = row ? await getCanvasTemplateApi(row.id) : null;
  if (seq !== openSequence) return;
  editing.value = detail;
  await formApi.updateSchema([
    { fieldName: 'key', componentProps: { disabled: Boolean(detail) } },
  ]);
  if (detail) {
    await formApi.setValues({
      key: detail.key,
      name: detail.name,
      description: detail.description,
      paper: detail.paper,
      ink: detail.ink,
      accent: detail.accent,
      marks: detail.marks,
      sortOrder: detail.sortOrder,
    });
  }
  modalApi.setState({ confirmDisabled: false });
}

defineExpose({ open });
</script>

<template>
  <Modal class="w-[720px] max-w-[96vw]">
    <div class="space-y-4">
      <div v-if="editing" class="flex items-center gap-2">
        <Tag :color="editing.enabled ? 'green' : 'default'">
          {{ editing.enabled ? '已启用' : '已停用' }}
        </Tag>
        <span class="text-muted-foreground text-xs">revision {{ editing.revision }}</span>
      </div>
      <Form />
    </div>
  </Modal>
</template>
