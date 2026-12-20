<script setup lang="ts">
import { Button, Tooltip } from 'ant-design-vue';

withDefaults(defineProps<{ designId: string; label?: string }>(), {
  label: '查看设计',
});
</script>

<template>
  <RouterLink
    v-if="$router.hasRoute('DesignDetail')"
    v-slot="{ href, navigate }"
    custom
    :to="{ name: 'DesignDetail', params: { designId } }"
  >
    <Tooltip :title="label">
      <Button
        v-access:code="['design-records.detail']"
        :aria-label="label"
        type="link"
        size="small"
        :href="href"
        @click="navigate"
      >
        <span class="icon-[lucide--panels-top-left]" aria-hidden="true"></span>
      </Button>
    </Tooltip>
  </RouterLink>
</template>
