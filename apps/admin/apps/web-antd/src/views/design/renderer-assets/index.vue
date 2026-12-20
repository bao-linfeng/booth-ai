<script setup lang="ts">
import type { Fs62RendererAsset } from '#/api/core/fs62-renderer-assets';

import { computed, ref } from 'vue';

import { Page } from '@vben/common-ui';

import { Button, message, Modal, Tag, Tooltip } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { deleteFs62RendererAssetApi } from '#/api/core/fs62-renderer-assets';

import Fs62RendererAssetUploadModal from './components/Fs62RendererAssetUploadModal.vue';
import {
  categoryLabels,
  createFormOptions,
  createGridOptions,
} from './options';

const uploadModalRef = ref<InstanceType<typeof Fs62RendererAssetUploadModal>>();
const allAssets = ref<Fs62RendererAsset[]>([]);

const hasScene = computed(() => allAssets.value.some((a) => a.key === 'scene'));
const hasLibrary = computed(() =>
  allAssets.value.some((a) => a.key === 'parts-library'),
);

const formOptions = createFormOptions();
const gridOptions = createGridOptions((assets) => {
  allAssets.value = assets;
});

const [Grid, gridApi] = useVbenVxeGrid({ formOptions, gridOptions });

function handleUpload() {
  uploadModalRef.value?.open();
}

function handleDelete(row: Fs62RendererAsset) {
  Modal.confirm({
    title: `删除「${row.fileName}」？`,
    content: '删除后对应 FS62 渲染功能将不可用，确认继续？',
    okType: 'danger',
    okText: '删除',
    cancelText: '取消',
    onOk: async () => {
      await deleteFs62RendererAssetApi(row.key);
      message.success('资源已删除');
      gridApi.reload();
    },
  });
}

function formatSize(sizeBytes: number) {
  return `${(sizeBytes / 1024 / 1024).toFixed(2)} MB`;
}

function onReload() {
  gridApi.reload();
}
</script>

<template>
  <Page auto-content-height>
    <Grid>
      <template #toolbar-actions>
        <div class="flex items-center gap-2">
          <Tooltip title="场景文件配置状态">
            <Tag :color="hasScene ? 'green' : 'red'">
              {{ hasScene ? '场景已配置' : '缺少场景' }}
            </Tag>
          </Tooltip>
          <Tooltip title="零件库配置状态">
            <Tag :color="hasLibrary ? 'green' : 'red'">
              {{ hasLibrary ? '零件库已配置' : '缺少零件库' }}
            </Tag>
          </Tooltip>
          <Button
            v-access:code="['fs62-renderer-assets.upload']"
            type="primary"
            @click="handleUpload"
          >
            上传资源
          </Button>
        </div>
      </template>

      <template #category="{ row }: { row: Fs62RendererAsset }">
        <Tag
          :color="
            row.category === 'scene'
              ? 'blue'
              : row.category === 'parts-library'
                ? 'purple'
                : 'cyan'
          "
        >
          {{ categoryLabels[row.category] }}
        </Tag>
      </template>

      <template #sizeBytes="{ row }: { row: Fs62RendererAsset }">
        {{ formatSize(row.sizeBytes) }}
      </template>

      <template #action="{ row }: { row: Fs62RendererAsset }">
        <Tooltip title="删除">
          <Button
            v-access:code="['fs62-renderer-assets.delete']"
            danger
            size="small"
            type="link"
            @click="handleDelete(row)"
          >
            <span class="icon-[lucide--trash-2]"></span>
          </Button>
        </Tooltip>
      </template>
    </Grid>

    <Fs62RendererAssetUploadModal ref="uploadModalRef" @reload="onReload" />
  </Page>
</template>
