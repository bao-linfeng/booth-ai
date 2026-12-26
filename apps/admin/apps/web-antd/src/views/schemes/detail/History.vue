<script setup lang="ts">
import type { SchemeEvent, SchemeListRow } from '#/api/core/schemes';

import { ref, watch } from 'vue';

import { formatDate } from '@vben/utils';

import { Button, Empty, Timeline, TimelineItem } from 'ant-design-vue';

import { getSchemeHistoryApi } from '#/api/core/schemes';
const props = defineProps<{ scheme: SchemeListRow }>();
const events = ref<SchemeEvent[]>([]);
const loading = ref(false);
let seq = 0;
async function load() {
  const id = ++seq;
  loading.value = true;
  try {
    const data = await getSchemeHistoryApi(props.scheme.code);
    if (seq === id) events.value = data;
  } finally {
    if (seq === id) loading.value = false;
  }
}
watch(() => props.scheme, load, { immediate: true });
</script>
<template>
  <Button :loading="loading" class="mb-5" @click="load">刷新记录</Button>
  <Timeline v-if="events.length">
    <TimelineItem v-for="(e, i) in events" :key="i">
      <strong>{{ e.action }}</strong> ·
      {{ formatDate(e.createdAt, 'YYYY-MM-DD HH:mm:ss') }} · 操作人
      {{ e.adminId ?? '未记录' }} · 方案修订 {{ e.revision ?? '未记录' }}
      <span v-if="e.bomRevision != null"> · 清单修订 {{ e.bomRevision }}</span>
      <div v-if="e.reason">{{ e.reason }}</div>
    </TimelineItem>
  </Timeline>
  <Empty v-else-if="!loading" description="暂无可见操作记录" />
</template>
