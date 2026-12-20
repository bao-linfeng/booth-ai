<script setup lang="ts">
import type { DesignRendererAsset } from '#/api/core/design/renderer-assets';

import { computed, ref } from 'vue';

import { Page } from '@vben/common-ui';

import { Button, message, Modal, Tag, Tooltip } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { deleteDesignRendererAssetApi } from '#/api/core/design/renderer-assets';

import DesignRendererAssetUploadModal from './components/DesignRendererAssetUploadModal.vue';
import {
  categoryLabels,
  createFormOptions,
  createGridOptions,
} from './options';

const uploadModalRef =
  ref<InstanceType<typeof DesignRendererAssetUploadModal>>();
const allAssets = ref<DesignRendererAsset[]>([]);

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

function handleDelete(row: DesignRendererAsset) {
  Modal.confirm({
    title: `删除「${row.filename}」？`,
    content: '删除后对应的展台渲染功能将不可用，确认继续？',
    okType: 'danger',
    okText: '删除',
    cancelText: '取消',
    onOk: async () => {
      await deleteDesignRendererAssetApi(row.key);
      message.success('资源已删除');
      gridApi.reload();
    },
  });
}

function formatSize(byteSize: number) {
  return `${(byteSize / 1024 / 1024).toFixed(2)} MB`;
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
            v-access:code="['design-renderer-assets.upload']"
            type="primary"
            @click="handleUpload"
          >
            上传资源
          </Button>
        </div>
      </template>

      <template #category="{ row }: { row: DesignRendererAsset }">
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

      <template #byteSize="{ row }: { row: DesignRendererAsset }">
        {{ formatSize(row.byteSize) }}
      </template>

      <template #action="{ row }: { row: DesignRendererAsset }">
        <Tooltip title="删除">
          <Button
            v-access:code="['design-renderer-assets.delete']"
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

    <DesignRendererAssetUploadModal ref="uploadModalRef" @reload="onReload" />
  </Page>
</template>
