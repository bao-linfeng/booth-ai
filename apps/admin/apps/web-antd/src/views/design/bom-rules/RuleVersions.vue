<script setup lang="ts">
import type { DesignBomRuleVersion } from '#/api/core/design/bom-rules';

import { formatDateTime } from '@vben/utils';

import { Button, Tag, Tooltip } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { ruleApi } from '#/api/core/design/bom-rules';
const props = defineProps<{
  productSystem: string;
  active: number;
  canPublish: boolean;
  disabled: boolean;
}>();
defineEmits<{ restore: [number]; inspect: [number] }>();
const [Grid] = useVbenVxeGrid<DesignBomRuleVersion>({
  gridClass: 'p-0',
  gridOptions: {
    columns: [
      {
        field: 'version',
        title: '版本',
        width: 140,
        slots: { default: 'version' },
      },
      { field: 'description', title: '修改说明', align: 'left', minWidth: 200 },
      {
        field: 'createdBy',
        title: '发布人',
        width: 160,
        formatter: ({ row }: { row: DesignBomRuleVersion }) =>
          row.createdBy || '系统',
      },
      {
        field: 'createdAt',
        title: '发布时间',
        width: 190,
        formatter: ({ row }: { row: DesignBomRuleVersion }) =>
          formatDateTime(row.createdAt),
      },
      {
        title: '操作',
        width: 108,
        fixed: 'right',
        slots: { default: 'actions' },
      },
    ],
    rowConfig: { keyField: 'version' },
    showOverflow: 'tooltip',
    pagerConfig: { enabled: false },
    proxyConfig: {
      ajax: {
        query: async () => {
          const items = await ruleApi(props.productSystem).versions();
          return { items, total: items.length };
        },
      },
    },
  },
  tableTitle: '已发布版本',
});
</script>
<template>
  <Grid>
    <template #version="{ row }">
      <span class="mr-2">v{{ row.version }}</span>
      <Tag :color="row.version === active ? 'green' : 'default'">
        {{ row.version === active ? '生效' : '历史' }}
      </Tag>
    </template>
    <template #actions="{ row }">
      <Tooltip title="查看并对比">
        <Button
          type="link"
          size="small"
          aria-label="查看并对比"
          :disabled="disabled"
          @click="$emit('inspect', row.version)"
        >
          <span class="icon-[lucide--eye]"></span>
        </Button>
      </Tooltip>
      <Tooltip v-if="canPublish && row.version !== active" title="恢复为草稿">
        <Button
          type="link"
          size="small"
          aria-label="恢复为草稿"
          :disabled="disabled"
          @click="$emit('restore', row.version)"
        >
          <span class="icon-[lucide--history]"></span>
        </Button>
      </Tooltip>
    </template>
  </Grid>
</template>
