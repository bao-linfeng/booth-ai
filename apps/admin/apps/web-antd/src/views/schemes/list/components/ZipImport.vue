<script setup lang="ts">
import type { ImportRow } from '../resource-import';

import { computed, ref } from 'vue';

import { useAccess } from '@vben/access';
import { useVbenModal } from '@vben/common-ui';

import { Alert, Button, message, Upload } from 'ant-design-vue';

import { localGridProxy, useVbenVxeGrid } from '#/adapter/vxe-table';

import { commitResources, previewResources } from '../resource-import';
import { extractResources } from '../resource-zip';

const emit = defineEmits(['done']);
const { hasAccessByCodes } = useAccess();
const can = (code: string) => hasAccessByCodes([code]);
const allowed = computed(() =>
  [
    'scheme-boms.import',
    ...['rendering', 'mask', 'artwork', 'drawing', 'model'].map(
      (type) => `assets-${type}s.upload`,
    ),
  ].some((code) => can(code)),
);
const rows = ref<ImportRow[]>([]);
const errorText = ref('');
const busy = ref(false);
const ready = computed(() =>
  rows.value.filter((r) => r.status === '待确认' || r.status === '失败'),
);
const [Modal, modal] = useVbenModal({
  title: 'ZIP 资源导入',
  onBeforeClose: () => !busy.value,
  onClosed() {
    rows.value = [];
    errorText.value = '';
  },
});
function choose(file: File) {
  if (!busy.value) void preview(file);
  return false;
}
async function preview(file: File) {
  busy.value = true;
  rows.value = [];
  errorText.value = '';
  try {
    const groups = await extractResources(file);
    for (const [code, items] of groups) {
      const row: ImportRow = {
        code,
        items,
        status: '检查中',
        impact: '',
        issue: '',
      };
      try {
        await previewResources(row, can);
      } catch (error) {
        row.issue = error instanceof Error ? error.message : '校验失败';
        row.status = '无法导入';
      }
      rows.value.push(row);
      if (rows.value.length > 1) await zipApi.query();
    }
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : 'ZIP 解析失败';
  } finally {
    busy.value = false;
  }
}
async function submit() {
  if (busy.value) return;
  busy.value = true;
  try {
    for (const row of ready.value) await commitResources(row);
    if (ready.value.length > 0)
      message.warning('部分资源提交失败，重试将跳过成功项');
    else message.success('可导入的方案已处理完成');
    emit('done');
  } finally {
    busy.value = false;
  }
}
const [ZipGrid, zipApi] = useVbenVxeGrid<ImportRow>({
  gridClass: 'p-0',
  gridOptions: {
    showOverflow: false,
    rowConfig: { keyField: 'code' },
    pagerConfig: { enabled: true, pageSize: 8, pageSizes: [8, 16, 32] },
    proxyConfig: localGridProxy(() => rows.value),
    columns: [
      { title: '方案编号', field: 'code', width: 135 },
      { title: '文件', slots: { default: 'files' } },
      { title: '影响', field: 'impact' },
      { title: '状态', field: 'status', width: 105 },
      { title: '异常', field: 'issue' },
    ],
  },
});
</script>
<template>
  <Button v-if="allowed" @click="modal.open()">ZIP 资源导入</Button>
  <Modal class="w-[960px]">
    <div class="space-y-3">
      <Alert
        show-icon
        type="info"
        message="按方案编号建目录，同名资源禁止覆盖，清单将整份替换。已发布方案变更后会下架。"
      >
        <template #description>
          每套方案下放置
          rendering、mask、artwork（PNG、JPG、WebP），model（SKP），drawing（PDF、PNG、JPG）和
          bom.xlsx。蒙版与效果图按同名、同尺寸配对。报馆图可命名为
          front、left、top。
          <br />压缩包 ≤ 100 MB，最多 200 个文件，每个 ≤ 50 MB，解压总量 ≤ 200
          MB。按文件依次提交，失败时保留已成功项。
        </template>
      </Alert>
      <Upload
        accept=".zip"
        :show-upload-list="false"
        :before-upload="choose"
        :disabled="busy"
      >
        <Button :loading="busy">选择 ZIP 并预览</Button>
      </Upload>
      <Alert v-if="errorText" type="error" :message="errorText" />
      <ZipGrid v-if="rows.length">
        <template #files="{ row }">
          <div v-for="item in row.items" :key="item.key" class="break-all">
            {{ item.done ? '✓ ' : '' }}{{ item.type }} / {{ item.file.name }}
          </div>
        </template>
      </ZipGrid>
    </div>
    <template #footer>
      <span class="mr-3">可提交 {{ ready.length }} 套，其中
        {{ ready.filter((r) => r.published).length }} 套已发布</span>
      <Button :disabled="busy" @click="modal.close()">关闭</Button>
      <Button type="primary" :disabled="busy || !ready.length" @click="submit">
        {{
          ready.some((r) => r.status === '失败')
            ? '重试失败项'
            : '确认导入可用项'
        }}
      </Button>
    </template>
  </Modal>
</template>
