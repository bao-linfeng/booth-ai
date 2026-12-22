<script setup lang="ts">
import type {
  CanvasTemplate,
  CreateTemplateInput,
  UpdateTemplateInput,
} from '#/api/core/design/canvas-templates';

import { ref } from 'vue';

import { useAccess } from '@vben/access';
import { useVbenModal } from '@vben/common-ui';

import { Alert, message } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import {
  createCanvasTemplateApi,
  getCanvasTemplateApi,
  updateCanvasTemplateApi,
} from '#/api/core/design/canvas-templates';

const emit = defineEmits<{ reload: [] }>();
const { hasAccessByCodes } = useAccess();
const editing = ref<CanvasTemplate | null>(null);
const ready = ref(false);
const loadFailed = ref(false);
const submitting = ref(false);
let openSequence = 0;

const [Form, formApi] = useVbenForm({
  commonConfig: { labelWidth: 100 },
  wrapperClass: 'grid-cols-1 md:grid-cols-2',
  showDefaultActions: false,
  handleSubmit: async (values) => {
    if (!ready.value || submitting.value) return;
    submitting.value = true;
    modalApi.lock();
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
        if (
          typeof values.enabled === 'boolean' &&
          values.enabled !== editing.value.enabled
        ) {
          input.enabled = values.enabled;
        }
        await updateCanvasTemplateApi(editing.value.id, input);
      } else {
        const input: CreateTemplateInput = {
          key: values.key as string,
          enabled: values.enabled as boolean,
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
      message.success(editing.value ? '模板已更新' : '已创建模板');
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
      fieldName: 'key',
      label: '模板标识',
      rules: 'required',
      componentProps: {
        placeholder: '小写字母、数字、连字符，如 coast',
        maxlength: 60,
      },
    },
    {
      component: 'Input',
      fieldName: 'name',
      label: '模板名称',
      rules: 'required',
      componentProps: { placeholder: '极简杂志', maxlength: 60 },
    },
    {
      component: 'Input',
      fieldName: 'paper',
      label: '底色',
      rules: 'required',
      componentProps: { placeholder: '#F3F0E7', maxlength: 7 },
    },
    {
      component: 'Input',
      fieldName: 'ink',
      label: '墨色',
      rules: 'required',
      componentProps: { placeholder: '#102D37', maxlength: 7 },
    },
    {
      component: 'Input',
      fieldName: 'accent',
      label: '强调色',
      rules: 'required',
      componentProps: { placeholder: '#72C6AF', maxlength: 7 },
    },
    {
      component: 'Input',
      fieldName: 'marks',
      label: '标记色',
      rules: 'required',
      componentProps: { placeholder: '#62938F', maxlength: 7 },
    },
    {
      component: 'InputNumber',
      fieldName: 'sortOrder',
      label: '排序',
      componentProps: { min: 0, max: 9999, placeholder: '0', class: 'w-full' },
    },
    {
      component: 'Switch',
      fieldName: 'enabled',
      label: '状态',
      defaultValue: true,
      componentProps: { checkedChildren: '启用', unCheckedChildren: '停用' },
    },
    {
      component: 'Textarea',
      fieldName: 'description',
      label: '描述',
      formItemClass: 'md:col-span-2',
      componentProps: { placeholder: '留白 · 细线', maxlength: 120, rows: 2 },
    },
  ],
});

const [Modal, modalApi] = useVbenModal({
  centered: true,
  closeOnClickModal: false,
  onConfirm: () => formApi.validateAndSubmit(),
  onOpenChange: (isOpen) => {
    if (!isOpen) {
      ready.value = false;
      openSequence++;
    }
  },
});

async function open(row?: CanvasTemplate) {
  if (submitting.value) return;
  const seq = ++openSequence;
  editing.value = null;
  ready.value = false;
  loadFailed.value = false;
  modalApi.setState({
    title: row ? '编辑画面模板' : '新建画面模板',
    confirmDisabled: true,
    loading: true,
  });
  modalApi.open();
  try {
    await formApi.reset();
    const detail = row ? await getCanvasTemplateApi(row.id) : null;
    if (seq !== openSequence) return;
    formApi.updateSchema([
      { fieldName: 'key', componentProps: { disabled: Boolean(detail) } },
      {
        fieldName: 'enabled',
        componentProps: {
          disabled:
            !!detail &&
            !hasAccessByCodes([
              detail.enabled
                ? 'design-canvas-templates.disable'
                : 'design-canvas-templates.enable',
            ]),
        },
      },
    ]);
    if (detail) {
      await formApi.setValues(detail);
      if (seq !== openSequence) return;
      editing.value = detail;
    }
    ready.value = true;
  } catch {
    if (seq === openSequence) loadFailed.value = true;
  } finally {
    if (seq === openSequence) {
      modalApi.setState({ confirmDisabled: !ready.value, loading: false });
    }
  }
}

defineExpose({ open });
</script>

<template>
  <Modal class="w-200">
    <div class="space-y-4">
      <Alert
        v-if="loadFailed"
        message="无法读取模板详情，请关闭弹窗后重试。"
        show-icon
        type="error"
      />
      <Form v-show="ready" />
    </div>
  </Modal>
</template>
