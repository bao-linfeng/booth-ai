<script setup lang="ts">
import { ref } from 'vue';

import { Page } from '@vben/common-ui';

import { Button, Tag, Tooltip } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';

import UserDetailModal from './components/UserDetailModal.vue';
import { createFormOptions, createGridOptions } from './options';

const formOptions = createFormOptions();
const gridOptions = createGridOptions();
const [Grid] = useVbenVxeGrid({ formOptions, gridOptions });

const detailModalRef = ref<InstanceType<typeof UserDetailModal>>();

const handleDetail = (row: any) => {
  detailModalRef.value?.open(row.id);
};
</script>

<template>
  <Page auto-content-height>
    <Grid>
      <template #status="{ row }">
        <Tag :color="row.enabled ? 'success' : 'error'">
          {{ row.enabled ? '正常' : '禁用' }}
        </Tag>
      </template>
      <template #action="{ row }">
        <Tooltip title="详情">
          <Button
            aria-label="详情"
            v-access:code="['users.detail']"
            type="link"
            size="small"
            @click="handleDetail(row)"
          >
            <span class="icon-[lucide--eye]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
      </template>
    </Grid>

    <UserDetailModal ref="detailModalRef" />
  </Page>
</template>
