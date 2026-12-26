<script setup lang="ts">
import type { BomRecord } from '#/api/core/bom';
import type { SchemeListRow } from '#/api/core/schemes';

import { computed, ref, watch } from 'vue';

import { VbenCheckbox } from '@vben/common-ui';

import { Button, Empty } from 'ant-design-vue';

import { localGridProxy, useVbenVxeGrid } from '#/adapter/vxe-table';
import { getBomApi } from '#/api/core/bom';

import Workspace from '../../projects/bom/index.vue';
import { issues, summarize } from '../../projects/bom/summary';
import { bomLabels } from '../list/progress';
const props = defineProps<{ scheme: SchemeListRow }>();
defineEmits<{ refresh: [] }>();
const workspace = ref<InstanceType<typeof Workspace>>();
const bom = ref<BomRecord>();
const loading = ref(false);
const onlyIssues = ref(false);
let seq = 0;
watch(
  () => props.scheme,
  async (s) => {
    const id = ++seq;
    loading.value = true;
    try {
      const data = await getBomApi(s.code);
      if (id === seq) bom.value = data;
    } finally {
      if (id === seq) loading.value = false;
    }
  },
  { immediate: true },
);
const summary = computed(() => summarize(bom.value?.items ?? []));
const rows = computed(() =>
  (bom.value?.items ?? [])
    .map((row) => ({
      ...row,
      issue: issues(row),
      quantityText: `${row.sourceQuantity} ${row.sourceUnit}`,
    }))
    .filter((r) => !onlyIssues.value || r.issue),
);
type ChecklistRow = (typeof rows.value)[number];
const [Grid, gridApi] = useVbenVxeGrid<ChecklistRow>({
  gridClass: 'p-0',
  gridOptions: {
    rowConfig: { keyField: 'id' },
    pagerConfig: { enabled: true, pageSize: 10 },
    proxyConfig: localGridProxy(() => rows.value),
    showOverflow: false,
    columns: [
      { title: '序号', field: 'ordinal', minWidth: 68 },
      { title: '产品名称', field: 'productName', minWidth: 230 },
      { title: '型号', field: 'productModel', minWidth: 140 },
      { title: '规格 (mm)', field: 'specificationMm', minWidth: 110 },
      { title: '数量', field: 'quantityText', minWidth: 140 },
      { title: '重量 (kg)', field: 'totalWeightKg', minWidth: 100 },
      { title: '金额 (元)', field: 'totalPrice', minWidth: 100 },
      { title: '来源行', field: 'sourceRow', minWidth: 85 },
      { title: '异常说明', field: 'issue', minWidth: 140 },
    ],
  },
});
watch([onlyIssues, bom], (_, [, previous]) => {
  if (previous?.items.length && bom.value?.items.length) void gridApi.reload();
});
</script>
<template>
  <div v-loading="loading" class="flex flex-col gap-4">
    <div class="flex flex-wrap items-center gap-3">
      <strong>{{
        bom && bom.status !== 'absent' ? bomLabels[bom.status] : '未导入'
      }}</strong>清单修订 {{ bom?.revision ?? '—' }}
      <Button type="primary" @click="workspace?.open(scheme.code, 'edit')">
        {{
          bom?.status === 'verified'
            ? '查看 / 下载'
            : bom?.items.length
              ? '维护 / 导入 / 核验'
              : '导入 Excel'
        }}
      </Button>
    </div>
    <template v-if="bom?.items.length">
      <div class="flex flex-wrap gap-5">
        <strong>物料 {{ summary.kinds }} 种</strong>数量（按原单位）
        {{ summary.quantities }} · 重量 {{ summary.weight }} kg · 金额
        {{ summary.price }} 元
      </div>
      <div class="text-muted-foreground">
        重量缺失 {{ summary.missingWeight }} 行，金额缺失
        {{ summary.missingPrice }} 行。汇总仅计已填写数值，不同单位分别统计。
      </div>
      <Grid>
        <template #toolbar-actions>
          <VbenCheckbox v-model="onlyIssues">仅看异常行</VbenCheckbox>
        </template>
      </Grid>
    </template>
    <Empty v-else description="暂无结构化清单" />
    <Workspace
      ref="workspace"
      :published="scheme.publishStatus === 'published'"
      @reload="$emit('refresh')"
    />
  </div>
</template>
