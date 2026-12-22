<script setup lang="ts">
import type { UploadFile } from 'ant-design-vue';

import type {
  CreateFixtureModelInput,
  FixtureModel,
  UpdateFixtureModelInput,
} from '#/api/core/design/fixtures';

import { computed, h, markRaw, ref } from 'vue';

import { useAccess } from '@vben/access';
import { useVbenModal } from '@vben/common-ui';
import { IconifyIcon } from '@vben/icons';

import { Alert, Button, message, Tag, Upload } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import {
  createFixtureModelApi,
  getFixtureModelApi,
  updateFixtureModelApi,
  uploadBlendApi,
  uploadThumbnailApi,
} from '#/api/core/design/fixtures';

const emit = defineEmits<{ reload: [] }>();

const { hasAccessByCodes } = useAccess();

const type = ref<'新建' | '编辑'>('新建');
const editingId = ref('');
const editingRevision = ref(0);
const existingBlendKey = ref('');
const thumbnailFiles = ref<UploadFile[]>([]);
const blendFiles = ref<UploadFile[]>([]);
const ready = ref(false);
const loadFailed = ref(false);
const submitting = ref(false);
let openSequence = 0;

const selectedBlendFile = computed(() => blendFiles.value[0]);

function formatFileSize(bytes?: number) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function toThumbnailFileList(model: FixtureModel): UploadFile[] {
  if (!model.thumbnailUrl) return [];
  return [
    {
      uid: 'existing-thumbnail',
      name: model.thumbnailKey?.split('/').pop() || 'thumbnail.webp',
      status: 'done',
      url: model.thumbnailUrl,
    },
  ];
}

const [Form, formApi] = useVbenForm({
  commonConfig: { labelWidth: 100 },
  wrapperClass: 'grid-cols-2',
  showDefaultActions: false,
  handleValuesChange: (values, fieldsChanged) => {
    if (fieldsChanged.includes('thumbnailFileList')) {
      thumbnailFiles.value =
        (values.thumbnailFileList as undefined | UploadFile[]) ?? [];
    }
    if (fieldsChanged.includes('blendFileList')) {
      blendFiles.value =
        (values.blendFileList as undefined | UploadFile[]) ?? [];
    }
  },
  handleSubmit: async (values) => {
    if (!ready.value || submitting.value) return;
    const thumbnailFile = (
      values.thumbnailFileList as undefined | UploadFile[]
    )?.[0]?.originFileObj as File | undefined;
    const blendFile = (values.blendFileList as undefined | UploadFile[])?.[0]
      ?.originFileObj as File | undefined;

    submitting.value = true;
    modalApi.setState({ confirmLoading: true });
    try {
      const wasEditing = type.value === '编辑';
      let savedModel: FixtureModel | null = null;
      let savedBaseInfo = false;

      if (wasEditing) {
        if (hasAccessByCodes(['design-fixtures.update'])) {
          const input: UpdateFixtureModelInput = {
            name: values.name as string,
            widthMm: values.widthMm as number,
            depthMm: values.depthMm as number,
            heightMm: values.heightMm as number,
            publisher: (values.publisher as string) || null,
            license: (values.license as string) || null,
            sku: (values.sku as string) || null,
            sortOrder: values.sortOrder as number | undefined,
            expectedRevision: editingRevision.value,
          };
          savedModel = await updateFixtureModelApi(editingId.value, input);
          editingRevision.value = savedModel.revision;
          savedBaseInfo = true;
        }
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
        savedModel = await createFixtureModelApi(input);
        type.value = '编辑';
        editingId.value = savedModel.id;
        editingRevision.value = savedModel.revision;
        modalApi.setState({ title: `编辑：${savedModel.name}` });
        await formApi.updateSchema([
          { fieldName: 'id', componentProps: { disabled: true } },
          {
            fieldName: 'groupName',
            componentProps: {
              disabled: true,
              options: [
                { label: savedModel.groupName, value: savedModel.groupName },
              ],
            },
          },
        ]);
        savedBaseInfo = true;
      }

      let uploadFailed = false;
      const targetId = savedModel?.id ?? editingId.value;
      if (thumbnailFile) {
        try {
          const updated = await uploadThumbnailApi(targetId, thumbnailFile);
          editingRevision.value = updated.revision;
          const uploadedThumb = toThumbnailFileList(updated);
          thumbnailFiles.value = uploadedThumb;
          await formApi.setFieldValue('thumbnailFileList', uploadedThumb);
          savedBaseInfo = true;
        } catch {
          uploadFailed = true;
          message.error('缩略图上传失败，请重试');
        }
      }

      if (blendFile) {
        try {
          const updated = await uploadBlendApi(targetId, blendFile);
          editingRevision.value = updated.revision;
          existingBlendKey.value = updated.blendKey ?? '';
          blendFiles.value = [];
          await formApi.setFieldValue('blendFileList', []);
          savedBaseInfo = true;
        } catch {
          uploadFailed = true;
          message.error('.blend 模型上传失败，请重试');
        }
      }

      if (savedBaseInfo) emit('reload');
      if (uploadFailed) return;

      message.success(wasEditing ? '已更新展具型号' : '已新建展具型号');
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
        class: 'w-full',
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
        class: 'w-full',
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
    {
      component: 'Upload',
      fieldName: 'thumbnailFileList',
      modelPropName: 'modelValue',
      label: '缩略图',
      formItemClass: 'col-span-2',
      componentProps: {
        accept: '.webp,.png,.jpg,.jpeg,image/webp,image/png,image/jpeg',
        beforeUpload: (file: File) => {
          const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
          if (!['jpeg', 'jpg', 'png', 'webp'].includes(ext)) {
            message.error('缩略图仅支持 webp / png / jpg / jpeg 格式');
            return Upload.LIST_IGNORE;
          }
          return false;
        },
        listType: 'picture-card',
        maxCount: 1,
        maxSize: 2,
      },
      renderComponentContent: () => ({
        default: () =>
          h('div', { class: 'flex flex-col items-center justify-center' }, [
            h(IconifyIcon, {
              icon: 'ant-design:plus-outlined',
              class: 'mb-1 size-5',
            }),
            h(
              'div',
              { class: 'text-xs' },
              thumbnailFiles.value.length > 0 ? '替换缩略图' : '上传缩略图',
            ),
          ]),
      }),
    },
    {
      component: markRaw(Upload.Dragger),
      fieldName: 'blendFileList',
      modelPropName: 'fileList',
      label: '.blend 资源',
      formItemClass: 'col-span-2',
      componentProps: {
        accept: '.blend',
        beforeUpload: (file: File) => {
          if (!file.name.toLowerCase().endsWith('.blend')) {
            message.error('模型文件仅支持 .blend 格式');
            return Upload.LIST_IGNORE;
          }
          if (file.size > 20 * 1024 * 1024) {
            message.error('.blend 文件大小不能超过 20MB');
            return Upload.LIST_IGNORE;
          }
          return false;
        },
        maxCount: 1,
        multiple: false,
        showUploadList: false,
      },
      renderComponentContent: () => ({
        default: () =>
          h('div', [
            h('p', { class: 'ant-upload-drag-icon' }, [
              h(IconifyIcon, {
                icon: 'ant-design:inbox-outlined',
                class: 'mx-auto size-10 text-primary',
              }),
            ]),
            h(
              'p',
              { class: 'ant-upload-text' },
              '点击或拖拽 .blend 文件到此区域上传',
            ),
            h(
              'p',
              { class: 'ant-upload-hint' },
              '仅支持 .blend 格式（最大 20MB）',
            ),
          ]),
      }),
    },
  ],
});

function clearBlendFile() {
  blendFiles.value = [];
  void formApi.setFieldValue('blendFileList', []);
}

const [Modal, modalApi] = useVbenModal({
  onConfirm: async () => {
    await formApi.validateAndSubmitForm();
  },
  onCancel: () => {
    modalApi.close();
  },
  onOpenChange: (isOpen) => {
    if (!isOpen) {
      ready.value = false;
      openSequence++;
    }
  },
});

async function open(record?: FixtureModel) {
  if (submitting.value) return;
  const seq = ++openSequence;
  ready.value = false;
  loadFailed.value = false;
  thumbnailFiles.value = [];
  blendFiles.value = [];
  existingBlendKey.value = '';
  modalApi.setState({
    title: record ? `编辑：${record.name}` : '新建展具型号',
    confirmDisabled: true,
    loading: Boolean(record),
  });
  modalApi.open();

  try {
    await formApi.resetForm();
    if (seq !== openSequence) return;

    const canUploadThumbnail = hasAccessByCodes([
      'design-fixtures.upload-thumbnail',
    ]);
    const canUploadBlend = hasAccessByCodes(['design-fixtures.upload-blend']);

    if (record) {
      const detail = await getFixtureModelApi(record.id);
      if (seq !== openSequence) return;
      const canUpdateBase = hasAccessByCodes(['design-fixtures.update']);
      type.value = '编辑';
      editingId.value = detail.id;
      editingRevision.value = detail.revision;
      existingBlendKey.value = detail.blendKey ?? '';

      const initialThumbnails = toThumbnailFileList(detail);
      thumbnailFiles.value = initialThumbnails;

      modalApi.setState({ title: `编辑：${detail.name}` });
      await formApi.updateSchema([
        { fieldName: 'id', componentProps: { disabled: true } },
        {
          fieldName: 'groupName',
          componentProps: {
            disabled: true,
            options: [{ label: detail.groupName, value: detail.groupName }],
          },
        },
        { fieldName: 'kind', componentProps: { disabled: !canUpdateBase } },
        { fieldName: 'name', componentProps: { disabled: !canUpdateBase } },
        { fieldName: 'widthMm', componentProps: { disabled: !canUpdateBase } },
        { fieldName: 'depthMm', componentProps: { disabled: !canUpdateBase } },
        { fieldName: 'heightMm', componentProps: { disabled: !canUpdateBase } },
        {
          fieldName: 'publisher',
          componentProps: { disabled: !canUpdateBase },
        },
        { fieldName: 'license', componentProps: { disabled: !canUpdateBase } },
        { fieldName: 'sku', componentProps: { disabled: !canUpdateBase } },
        {
          fieldName: 'sortOrder',
          componentProps: { disabled: !canUpdateBase },
        },
        {
          fieldName: 'thumbnailFileList',
          componentProps: { disabled: !canUploadThumbnail },
        },
        {
          fieldName: 'blendFileList',
          componentProps: { disabled: !canUploadBlend },
        },
      ]);
      await formApi.setValues({
        id: detail.id,
        groupName: detail.groupName,
        kind: detail.kind,
        name: detail.name,
        widthMm: detail.widthMm,
        depthMm: detail.depthMm,
        heightMm: detail.heightMm,
        publisher: detail.publisher ?? '',
        license: detail.license ?? '',
        sku: detail.sku ?? '',
        sortOrder: detail.sortOrder,
        thumbnailFileList: initialThumbnails,
        blendFileList: [],
      });
    } else {
      type.value = '新建';
      editingId.value = '';
      editingRevision.value = 0;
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
        { fieldName: 'kind', componentProps: { disabled: false } },
        { fieldName: 'name', componentProps: { disabled: false } },
        { fieldName: 'widthMm', componentProps: { disabled: false } },
        { fieldName: 'depthMm', componentProps: { disabled: false } },
        { fieldName: 'heightMm', componentProps: { disabled: false } },
        { fieldName: 'publisher', componentProps: { disabled: false } },
        { fieldName: 'license', componentProps: { disabled: false } },
        { fieldName: 'sku', componentProps: { disabled: false } },
        { fieldName: 'sortOrder', componentProps: { disabled: false } },
        {
          fieldName: 'thumbnailFileList',
          componentProps: { disabled: !canUploadThumbnail },
        },
        {
          fieldName: 'blendFileList',
          componentProps: { disabled: !canUploadBlend },
        },
      ]);
      await formApi.setValues({
        thumbnailFileList: [],
        blendFileList: [],
      });
    }
    if (seq !== openSequence) return;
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
    <div class="space-y-3">
      <Alert
        v-if="loadFailed"
        message="无法读取展具详情，请关闭弹窗后重试。"
        show-icon
        type="error"
      />
      <Form v-show="ready" />
      <div
        v-if="ready && (selectedBlendFile || existingBlendKey)"
        class="pl-[100px]"
      >
        <div
          v-if="selectedBlendFile"
          class="border-border flex items-center justify-between gap-2 rounded-md border px-3 py-2"
        >
          <div class="flex min-w-0 items-center gap-2">
            <IconifyIcon
              class="text-primary size-4 shrink-0"
              icon="ant-design:file-outlined"
            />
            <span class="truncate text-sm" :title="selectedBlendFile.name">
              {{ selectedBlendFile.name }}
            </span>
            <span
              v-if="selectedBlendFile.size"
              class="text-muted-foreground shrink-0 text-xs"
            >
              {{ formatFileSize(selectedBlendFile.size) }}
            </span>
          </div>
          <Button
            danger
            size="small"
            title="移除"
            type="text"
            @click="clearBlendFile"
          >
            <template #icon>
              <IconifyIcon icon="ant-design:delete-outlined" />
            </template>
          </Button>
        </div>
        <div
          v-else
          class="border-border flex items-center justify-between gap-2 rounded-md border px-3 py-2"
        >
          <div class="flex min-w-0 items-center gap-2">
            <IconifyIcon
              class="text-primary size-4 shrink-0"
              icon="ant-design:file-outlined"
            />
            <span class="truncate text-sm" :title="existingBlendKey">
              {{ existingBlendKey.split('/').pop() }}
            </span>
          </div>
          <Tag class="!mr-0 shrink-0" color="blue">已上传</Tag>
        </div>
      </div>
    </div>
  </Modal>
</template>
