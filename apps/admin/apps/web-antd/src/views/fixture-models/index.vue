<script setup lang="ts">
import type { UploadProps } from 'ant-design-vue';

import type { FixtureModel } from '#/api/core/fixture-models';

import { ref } from 'vue';

import { Page } from '@vben/common-ui';

import { Button, message, Modal, Tag, Upload } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  deleteFixtureModelApi,
  updateFixtureModelApi,
  uploadBlendApi,
  uploadThumbnailApi,
} from '#/api/core/fixture-models';

import FixtureModelFormModal from './components/FixtureModelFormModal.vue';
import { createFormOptions, createGridOptions } from './options';

const formOptions = createFormOptions();
const gridOptions = createGridOptions();
const [Grid, gridApi] = useVbenVxeGrid({ formOptions, gridOptions });

const formModalRef = ref<InstanceType<typeof FixtureModelFormModal>>();

function handleCreate() {
  formModalRef.value?.open();
}

function handleEdit(row: FixtureModel) {
  formModalRef.value?.open(row);
}

async function handleToggle(row: FixtureModel) {
  try {
    await updateFixtureModelApi(row.id, {
      enabled: !row.enabled,
      expectedRevision: row.revision,
    });
    message.success(row.enabled ? '已停用' : '已启用');
    gridApi.reload();
  } catch {
    message.error('操作失败，请刷新后重试');
  }
}

function handleDelete(row: FixtureModel) {
  Modal.confirm({
    title: `删除「${row.name}」？`,
    content: '删除后无法恢复，S3 上的缩略图和模型文件也将一并删除。',
    okType: 'danger',
    onOk: async () => {
      await deleteFixtureModelApi(row.id);
      message.success('已删除');
      gridApi.reload();
    },
  });
}

const thumbnailBeforeUpload =
  (row: FixtureModel): UploadProps['beforeUpload'] =>
  async (file) => {
    try {
      await uploadThumbnailApi(row.id, file as File);
      message.success('缩略图已上传');
      gridApi.reload();
    } catch {
      message.error('缩略图上传失败');
    }
    return false;
  };

const blendBeforeUpload =
  (row: FixtureModel): UploadProps['beforeUpload'] =>
  async (file) => {
    try {
      await uploadBlendApi(row.id, file as File);
      message.success('.blend 文件已上传');
      gridApi.reload();
    } catch {
      message.error('.blend 上传失败');
    }
    return false;
  };

function onReload() {
  gridApi.reload();
}
</script>

<template>
  <Page auto-content-height>
    <Grid>
      <template #toolbar-actions>
        <Button
          v-access:code="['fixture-models.create']"
          type="primary"
          @click="handleCreate"
        >
          新建展具型号
        </Button>
      </template>

      <template #thumbnail="{ row }: { row: FixtureModel }">
        <Tag :color="row.thumbnailKey ? 'green' : 'default'">
          {{ row.thumbnailKey ? '已上传' : '无' }}
        </Tag>
      </template>

      <template #blend="{ row }: { row: FixtureModel }">
        <Tag :color="row.blendKey ? 'blue' : 'default'">
          {{ row.blendKey ? '已上传' : '无' }}
        </Tag>
      </template>

      <template #enabled="{ row }: { row: FixtureModel }">
        <Tag :color="row.enabled ? 'green' : 'red'">
          {{ row.enabled ? '启用' : '停用' }}
        </Tag>
      </template>

      <template #action="{ row }: { row: FixtureModel }">
        <Button
          v-access:code="['fixture-models.update']"
          size="small"
          type="link"
          @click="handleEdit(row)"
        >
          编辑
        </Button>
        <Upload
          v-access:code="['fixture-models.upload-thumbnail']"
          :before-upload="thumbnailBeforeUpload(row)"
          :show-upload-list="false"
          accept="image/webp,image/png,image/jpeg"
        >
          <Button size="small" type="link">缩略图</Button>
        </Upload>
        <Upload
          v-access:code="['fixture-models.upload-blend']"
          :before-upload="blendBeforeUpload(row)"
          :show-upload-list="false"
          accept=".blend,application/x-blender,application/octet-stream"
        >
          <Button size="small" type="link">.blend</Button>
        </Upload>
        <Button
          v-access:code="['fixture-models.update']"
          size="small"
          type="link"
          @click="handleToggle(row)"
        >
          {{ row.enabled ? '停用' : '启用' }}
        </Button>
        <Button
          v-access:code="['fixture-models.delete']"
          danger
          size="small"
          type="link"
          @click="handleDelete(row)"
        >
          删除
        </Button>
      </template>
    </Grid>

    <FixtureModelFormModal ref="formModalRef" @reload="onReload" />
  </Page>
</template>
