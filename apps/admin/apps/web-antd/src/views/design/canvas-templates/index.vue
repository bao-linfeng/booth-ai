<script setup lang="ts">
import type { CanvasTemplate } from '#/api/core/design/canvas-templates';

import { ref } from 'vue';

import { Page } from '@vben/common-ui';

import { Button, message, Tag, Tooltip } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { updateCanvasTemplateApi } from '#/api/core/design/canvas-templates';

import CanvasTemplateFormModal from './components/CanvasTemplateFormModal.vue';
import { createFormOptions, createGridOptions } from './options';

const formOptions = createFormOptions();
const gridOptions = createGridOptions();
const [Grid, gridApi] = useVbenVxeGrid({ formOptions, gridOptions });

const formModalRef = ref<InstanceType<typeof CanvasTemplateFormModal>>();

function handleCreate() {
  formModalRef.value?.open();
}

function handleEdit(row: CanvasTemplate) {
  formModalRef.value?.open(row);
}

async function handleToggle(row: CanvasTemplate) {
  try {
    await updateCanvasTemplateApi(row.id, {
      enabled: !row.enabled,
      expectedRevision: row.revision,
    });
    message.success(row.enabled ? '已停用' : '已启用');
    gridApi.reload();
  } catch {
    message.error('操作失败，请刷新后重试');
  }
}

function onReload() {
  gridApi.reload();
}
</script>

<template>
  <Page auto-content-height>
    <Grid>
      <template #toolbar-actions>
        <Button
          v-access:code="['design-canvas-templates.create']"
          type="primary"
          @click="handleCreate"
        >
          新建模板
        </Button>
      </template>

      <template #preview="{ row }">
        <div
          class="relative h-7 w-14 overflow-hidden rounded border"
          :style="{ background: row.paper }"
        >
          <div
            class="absolute inset-x-0 bottom-0 h-2 opacity-80"
            :style="{ background: row.accent }"
          ></div>
          <div
            class="absolute left-1 top-1 h-1 w-6 rounded-sm opacity-50"
            :style="{ background: row.ink }"
          ></div>
        </div>
      </template>

      <template #enabled="{ row }">
        <Tag :color="row.enabled ? 'green' : 'default'">
          {{ row.enabled ? '启用' : '停用' }}
        </Tag>
      </template>

      <template #action="{ row }">
        <Tooltip title="编辑">
          <Button
            v-access:code="['design-canvas-templates.update']"
            type="link"
            size="small"
            @click="handleEdit(row as CanvasTemplate)"
          >
            <span class="icon-[lucide--pencil]"></span>
          </Button>
        </Tooltip>
        <Tooltip :title="row.enabled ? '停用' : '启用'">
          <Button
            v-access:code="[
              row.enabled
                ? 'design-canvas-templates.disable'
                : 'design-canvas-templates.enable',
            ]"
            type="link"
            size="small"
            :danger="row.enabled"
            @click="handleToggle(row as CanvasTemplate)"
          >
            <span
              :class="
                row.enabled
                  ? 'icon-[lucide--toggle-right]'
                  : 'icon-[lucide--toggle-left]'
              "
            ></span>
          </Button>
        </Tooltip>
      </template>
    </Grid>

    <CanvasTemplateFormModal ref="formModalRef" @reload="onReload" />
  </Page>
</template>
