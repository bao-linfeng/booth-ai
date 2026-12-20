<script setup lang="ts">
import type { UploadFile, UploadProps } from 'ant-design-vue';

import { ref } from 'vue';

import { useVbenModal } from '@vben/common-ui';

import { message, Upload } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { uploadDesignRendererAssetApi } from '#/api/core/design/renderer-assets';

const emit = defineEmits<{ reload: [] }>();

const selectedFile = ref<File | null>(null);
const fileList = ref<UploadFile[]>([]);

const [Form, formApi] = useVbenForm({
  layout: 'vertical',
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1',
  handleSubmit: async (values) => {
    if (!selectedFile.value) {
      message.error('请先选择文件');
      return;
    }

    let key: string;
    let expectedExt: string;

    if (values.assetType === 'stl') {
      const sku = selectedFile.value.name
        .replace(/\.stl$/i, '')
        .trim()
        .replaceAll('×', 'x');
      if (!/^[A-Za-z0-9_-]+$/.test(sku)) {
        message.error('料号只能包含字母、数字、下划线和连字符');
        return;
      }
      key = `stl:${sku}`;
      expectedExt = '.stl';
    } else {
      key = values.assetType as string;
      expectedExt = '.blend';
    }

    if (!selectedFile.value.name.toLowerCase().endsWith(expectedExt)) {
      message.error(`所选资源类型需要 ${expectedExt} 文件`);
      return;
    }

    try {
      modalApi.setState({ confirmLoading: true });
      await uploadDesignRendererAssetApi(key, selectedFile.value);
      message.success('资源上传成功');
      emit('reload');
      modalApi.close();
    } catch {
      message.error('资源上传失败');
    } finally {
      modalApi.setState({ confirmLoading: false });
    }
  },
  schema: [
    {
      component: 'Select',
      fieldName: 'assetType',
      label: '资源类型',
      rules: 'selectRequired',
      componentProps: {
        class: 'w-64',
        placeholder: '请选择',
        options: [
          { label: '默认场景 (.blend)', value: 'scene' },
          { label: '实体零件库 (.blend)', value: 'parts-library' },
          { label: 'STL 零件 (.stl)', value: 'stl' },
        ],
      },
    },
  ],
});

const [Modal, modalApi] = useVbenModal({
  onConfirm: async () => {
    await formApi.validateAndSubmitForm();
  },
  onCancel: () => {
    modalApi.close();
  },
});

const handleFileSelect: UploadProps['beforeUpload'] = (file) => {
  selectedFile.value = file as File;
  fileList.value = [
    { uid: file.uid, name: file.name, status: 'done' } as UploadFile,
  ];
  return false;
};

function open() {
  selectedFile.value = null;
  fileList.value = [];
  modalApi.setState({ title: '上传渲染资源' });
  modalApi.open();
  void formApi.resetForm();
}

defineExpose({ open });
</script>

<template>
  <Modal class="w-[750px] max-w-[calc(100vw-32px)]">
    <div class="px-4 pb-2">
      <Form />
      <div class="mb-2 text-sm font-medium">
        <span class="mr-1 text-red-500">*</span>上传文件
      </div>
      <Upload.Dragger
        :before-upload="handleFileSelect"
        :file-list="fileList"
        :max-count="1"
        accept=".blend,.stl"
        :show-upload-list="false"
        class="renderer-asset-uploader mb-4"
      >
        <p class="ant-upload-drag-icon">
          <span
            class="icon-[ant-design--inbox-outlined] inline-block size-10 text-4xl text-primary"
          ></span>
        </p>
        <p class="ant-upload-text">
          {{ selectedFile ? selectedFile.name : '点击或拖拽文件到此区域上传' }}
        </p>
        <p class="ant-upload-hint">
          请选择与资源类型对应的 .blend 或 .stl 文件
        </p>
      </Upload.Dragger>
    </div>
  </Modal>
</template>

<style scoped>
.renderer-asset-uploader :deep(.ant-upload-drag) {
  min-height: 166px;
  padding: 24px;
  border-radius: 8px;
}
</style>
