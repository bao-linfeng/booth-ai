<script setup lang="ts">
import type { CreditTransaction } from '#/api/core/credits';

import { computed } from 'vue';
import { useRouter } from 'vue-router';

import { Button, Tooltip } from 'ant-design-vue';

import { useCreditJobTarget } from '../credit-jobs';

const props = defineProps<{ row: CreditTransaction }>();
const emit = defineEmits<{ navigated: [] }>();
const router = useRouter();
const jobTarget = useCreditJobTarget();
const target = computed(() => jobTarget(props.row));

async function openJob() {
  if (target.value && !(await router.push(target.value))) emit('navigated');
}
</script>

<template>
  <Tooltip v-if="row.jobId" :title="row.jobId">
    <Button
      v-if="target"
      type="link"
      size="small"
      class="px-0"
      @click="openJob"
    >
      {{ row.jobId.slice(0, 8) }}
    </Button>
    <span v-else>{{ row.jobId.slice(0, 8) }}</span>
  </Tooltip>
  <span v-else class="text-gray-400">—</span>
</template>
