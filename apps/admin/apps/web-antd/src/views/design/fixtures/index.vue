<script setup lang="ts">
import type { FixtureModel } from '#/api/core/design/fixtures';

import { ref } from 'vue';

import { useAccess } from '@vben/access';
import { Page } from '@vben/common-ui';

import { Button, message, Modal, Switch, Tag, Tooltip } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  deleteFixtureModelApi,
  updateFixtureModelApi,
} from '#/api/core/design/fixtures';

import FixtureModelFormModal from './components/FixtureModelFormModal.vue';
import { createFormOptions, createGridOptions } from './options';

const { hasAccessByCodes } = useAccess();

const formOptions = createFormOptions();
const gridOptions = createGridOptions();
const [Grid, gridApi] = useVbenVxeGrid({ formOptions, gridOptions });

const formModalRef = ref<InstanceType<typeof FixtureModelFormModal>>();
const togglingIds = ref(new Set<string>());

function handleCreate() {
  formModalRef.value?.open();
}

function handleEdit(row: FixtureModel) {
  formModalRef.value?.open(row);
}

async function handleToggle(row: FixtureModel) {
  if (togglingIds.value.has(row.id)) return;
  const nextEnabled = !row.enabled;
  togglingIds.value = new Set(togglingIds.value).add(row.id);
  try {
    await updateFixtureModelApi(row.id, {
      enabled: nextEnabled,
      expectedRevision: row.revision,
    });
    row.enabled = nextEnabled;
    row.revision += 1;
    message.success(nextEnabled ? '已启用' : '已停用');
    gridApi.reload();
  } catch {
    message.error('操作失败，请刷新后重试');
  } finally {
    const next = new Set(togglingIds.value);
    next.delete(row.id);
    togglingIds.value = next;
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

function onReload() {
  gridApi.reload();
}
</script>

<template>
  <Page auto-content-height>
    <Grid>
      <template #toolbar-actions>
        <Button
          v-access:code="['design-fixtures.create']"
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
        <Switch
          :checked="row.enabled"
          :disabled="!hasAccessByCodes(['design-fixtures.update'])"
          :loading="togglingIds.has(row.id)"
          checked-children="启用"
          size="small"
          un-checked-children="停用"
          @change="handleToggle(row)"
        />
      </template>

      <template #action="{ row }: { row: FixtureModel }">
        <Tooltip title="编辑">
          <Button
            aria-label="编辑"
            v-access:code="[
              'design-fixtures.update',
              'design-fixtures.upload-thumbnail',
              'design-fixtures.upload-blend',
            ]"
            size="small"
            type="link"
            @click="handleEdit(row)"
          >
            <span class="icon-[lucide--pencil]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
        <Tooltip title="删除">
          <Button
            aria-label="删除"
            v-access:code="['design-fixtures.delete']"
            danger
            size="small"
            type="link"
            @click="handleDelete(row)"
          >
            <span class="icon-[lucide--trash-2]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
      </template>
    </Grid>

    <FixtureModelFormModal ref="formModalRef" @reload="onReload" />
  </Page>
</template>
