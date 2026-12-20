<script setup lang="ts">
import { ref } from 'vue';

import { Page } from '@vben/common-ui';

import { Button, message, Modal, Tag, Tooltip } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { deleteDictionaryApi } from '#/api/core/dictionaries';

import DictionaryDetailModal from './components/DictionaryDetailModal.vue';
import DictionaryFormModal from './components/DictionaryFormModal.vue';
import { createFormOptions, createGridOptions } from './options';

const formModalRef = ref<InstanceType<typeof DictionaryFormModal>>();
const detailModalRef = ref<InstanceType<typeof DictionaryDetailModal>>();

const [Grid, gridApi] = useVbenVxeGrid({
  formOptions: createFormOptions(),
  gridOptions: createGridOptions(),
});

function handleCreate() {
  formModalRef.value?.open();
}

function handleEdit(row: any) {
  formModalRef.value?.open(row);
}

function handleDetail(id: string) {
  detailModalRef.value?.open(id);
}

function handleDelete(row: any) {
  Modal.confirm({
    title: '确认删除',
    content: `确定要删除字典 ${row.name} 吗？相关字典项也会一并删除！`,
    onOk: async () => {
      try {
        await deleteDictionaryApi(row.id);
        message.success('删除成功');
        gridApi.reload();
      } catch {
        // 错误通常已被请求拦截器处理
      }
    },
  });
}
</script>

<template>
  <Page auto-content-height>
    <Grid>
      <template #toolbar-actions>
        <Button
          v-access:code="['dictionaries.create']"
          type="primary"
          @click="handleCreate"
        >
          新建字典
        </Button>
      </template>

      <template #enabled="{ row }">
        <Tag :color="row.enabled ? 'success' : 'error'">
          {{ row.enabled ? '启用' : '禁用' }}
        </Tag>
      </template>

      <template #action="{ row }">
        <Tooltip title="详情">
          <Button
            aria-label="详情"
            type="link"
            size="small"
            @click="handleDetail(row.id)"
          >
            <span class="icon-[lucide--eye]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
        <Tooltip title="编辑">
          <Button
            aria-label="编辑"
            v-access:code="['dictionaries.update']"
            type="link"
            size="small"
            @click="handleEdit(row)"
          >
            <span class="icon-[lucide--pencil]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
        <Tooltip title="删除">
          <Button
            aria-label="删除"
            v-access:code="['dictionaries.delete']"
            danger
            type="link"
            size="small"
            @click="handleDelete(row)"
          >
            <span class="icon-[lucide--trash-2]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
      </template>
    </Grid>

    <DictionaryFormModal ref="formModalRef" @reload="gridApi.reload()" />
    <DictionaryDetailModal ref="detailModalRef" @reload="gridApi.reload()" />
  </Page>
</template>
