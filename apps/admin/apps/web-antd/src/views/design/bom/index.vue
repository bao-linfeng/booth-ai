<script setup lang="ts">
import type { DesignBomFilters } from './options';

import type { DesignBomVersion } from '#/api/core/design/bom';

import { ref } from 'vue';

import { Page } from '@vben/common-ui';
import { downloadFileFromBlob } from '@vben/utils';

import { Button, message, Tooltip } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { downloadDesignBomVersionApi } from '#/api/core/design/bom';

import DesignDetailAction from '../DesignDetailAction.vue';
import DesignBomDetailModal from './components/DesignBomDetailModal.vue';
import { formOptions, gridOptions } from './options';

const [Grid] = useVbenVxeGrid<DesignBomVersion, DesignBomFilters>({
  formOptions,
  gridOptions,
  tableTitle: '清单记录',
});

const detailModal = ref<InstanceType<typeof DesignBomDetailModal>>();
const downloading = ref<string>();

async function download(row: DesignBomVersion) {
  if (downloading.value) return;
  downloading.value = row.id;
  try {
    const blob = await downloadDesignBomVersionApi(row.id);
    if (blob.size === 0 || !blob.type.includes('spreadsheetml'))
      throw new Error('Invalid XLSX');
    const name = row.name.replaceAll(/[<>:"/\\|?*]/g, '_');
    downloadFileFromBlob({
      source: blob,
      fileName: `${name}_v${row.revision}_设计清单.xlsx`,
    });
  } catch {
    message.error('下载设计清单失败，请重试。');
  } finally {
    downloading.value = undefined;
  }
}
</script>

<template>
  <Page auto-content-height>
    <Grid>
      <template #action="{ row }">
        <DesignDetailAction :design-id="row.designId" />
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

    <DesignBomDetailModal ref="detailModal" />
  </Page>
</template>
