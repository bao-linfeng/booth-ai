<script setup lang="ts">
import type { Fs62BomFilters } from './options';

import type { Fs62BomVersion } from '#/api/core/fs62-bom';

import { ref } from 'vue';

import { Page } from '@vben/common-ui';
import { downloadFileFromBlob } from '@vben/utils';

import { Button, message, Tooltip } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { downloadFs62BomVersionApi } from '#/api/core/fs62-bom';

import Fs62BomDetailModal from './components/Fs62BomDetailModal.vue';
import { formOptions, gridOptions } from './options';

const [Grid] = useVbenVxeGrid<Fs62BomVersion, Fs62BomFilters>({
  formOptions,
  gridOptions,
  tableTitle: '清单记录',
});

const detailModal = ref<InstanceType<typeof Fs62BomDetailModal>>();
const downloading = ref<string>();

async function download(row: Fs62BomVersion) {
  if (downloading.value) return;
  downloading.value = row.id;
  try {
    const blob = await downloadFs62BomVersionApi(row.id);
    if (blob.size === 0 || !blob.type.includes('spreadsheetml'))
      throw new Error('Invalid XLSX');
    const name = row.name.replaceAll(/[<>:"/\\|?*]/g, '_');
    downloadFileFromBlob({
      source: blob,
      fileName: `${name}_v${row.revision}_方案清单.xlsx`,
    });
  } catch {
    message.error('下载方案清单失败，请重试。');
  } finally {
    downloading.value = undefined;
  }
}
</script>

<template>
  <Page auto-content-height>
    <Grid>
      <template #action="{ row }">
        <RouterLink
          v-access:code="['generation.detail']"
          :to="`/ai-workbench/designs/${encodeURIComponent(row.designId)}`"
        >
          查看方案
        </RouterLink>
        <Tooltip title="查看清单">
          <Button
            aria-label="查看清单"
            type="link"
            size="small"
            @click="detailModal?.open(row.id)"
          >
            <span class="icon-[lucide--eye]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
        <Tooltip title="下载 Excel">
          <Button
            aria-label="下载 Excel"
            type="link"
            size="small"
            :loading="downloading === row.id"
            :disabled="Boolean(downloading && downloading !== row.id)"
            @click="download(row)"
          >
            <span class="icon-[lucide--download]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
      </template>
    </Grid>

    <Fs62BomDetailModal ref="detailModal" />
  </Page>
</template>
