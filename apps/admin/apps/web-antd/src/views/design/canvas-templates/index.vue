<script setup lang="ts">
import type { CanvasTemplate } from '#/api/core/design/canvas-templates';

import { ref } from 'vue';

import { useAccess } from '@vben/access';
import { Page } from '@vben/common-ui';

import { Button, message, Switch, Tooltip } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { updateCanvasTemplateApi } from '#/api/core/design/canvas-templates';

import CanvasTemplateFormModal from './components/CanvasTemplateFormModal.vue';
import { createFormOptions, createGridOptions } from './options';

const { hasAccessByCodes } = useAccess();
const togglingIds = ref(new Set<string>());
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

function canToggle(row: CanvasTemplate) {
  return hasAccessByCodes([
    row.enabled
      ? 'design-canvas-templates.disable'
      : 'design-canvas-templates.enable',
  ]);
}

async function handleToggle(row: CanvasTemplate) {
  if (!canToggle(row) || togglingIds.value.has(row.id)) return;
  togglingIds.value.add(row.id);
  try {
    const updated = await updateCanvasTemplateApi(row.id, {
      enabled: !row.enabled,
      expectedRevision: row.revision,
    });
    Object.assign(row, updated);
    message.success(updated.enabled ? '已启用' : '已停用');
    gridApi.reload();
  } catch {
    message.error('操作失败，请刷新后重试');
  } finally {
    togglingIds.value.delete(row.id);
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

      <template #enabled="{ row }: { row: CanvasTemplate }">
        <Switch
          :checked="row.enabled"
          :disabled="!canToggle(row)"
          :loading="togglingIds.has(row.id)"
          checked-children="启用"
          size="small"
          un-checked-children="停用"
          @change="handleToggle(row)"
        />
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
      </template>
    </Grid>

    <CanvasTemplateFormModal ref="formModalRef" @reload="onReload" />
  </Page>
</template>
