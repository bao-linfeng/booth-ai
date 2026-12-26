<script setup lang="ts">
import type { AdminConversation } from '#/api/core/customer-service';

import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

import { useAccess } from '@vben/access';
import { formatDateTime } from '@vben/utils';

import { Card, Tag } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  listConversationsApi,
  STATUS_LABELS,
} from '#/api/core/customer-service';

/** 项目详情“客服会话”：列出挂有该项目上下文的会话，需同时具备 projects.read 与 customer-service.read */
const props = defineProps<{ projectId: string }>();
const router = useRouter();
const { hasAccessByCodes } = useAccess();
const visible =
  hasAccessByCodes(['projects.read']) &&
  hasAccessByCodes(['customer-service.read']);
const items = ref<AdminConversation[]>([]);
const loading = ref(false);

const [Grid] = useVbenVxeGrid<AdminConversation>({
  gridClass: 'p-0',
  gridEvents: { cellClick: ({ row }: { row: AdminConversation }) => open(row) },
  gridOptions: {
    columns: [
      { field: 'conversationNo', title: '会话号', minWidth: 160 },
      { field: 'status', title: '状态', slots: { default: 'status' } },
      {
        field: 'agentName',
        title: '坐席',
        formatter: ({ row }: { row: AdminConversation }) =>
          row.agentName ?? '—',
      },
      {
        field: 'lastMessageAt',
        title: '最后消息',
        minWidth: 160,
        formatter: ({ row }: { row: AdminConversation }) =>
          row.lastMessageAt ? formatDateTime(row.lastMessageAt) : '—',
      },
    ],
    emptyText: '暂无关联的客服会话',
    rowClassName: 'cursor-pointer',
    rowConfig: { keyField: 'id' },
    pagerConfig: { enabled: false },
  },
});
const statusColors = {
  active: 'green',
  closed: 'default',
  queued: 'orange',
} as const;

onMounted(async () => {
  if (!visible) return;
  loading.value = true;
  try {
    const page = await listConversationsApi({
      pageSize: 50,
      projectId: props.projectId,
    });
    items.value = page.items;
  } finally {
    loading.value = false;
  }
});

function open(row: AdminConversation) {
  void router.push({
    name: 'CustomerServiceWorkbench',
    query: { conversationId: row.id },
  });
}
</script>

<template>
  <Card v-if="visible" title="客服会话">
    <Grid v-loading="loading" :table-data="items">
      <template #status="{ row }">
        <Tag :color="statusColors[(row as AdminConversation).status]">
          {{ STATUS_LABELS[(row as AdminConversation).status] }}
        </Tag>
      </template>
    </Grid>
  </Card>
</template>
