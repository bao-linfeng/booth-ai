<script setup lang="ts">
import { useRouter } from 'vue-router';

import { Page } from '@vben/common-ui';

import { Button, Card } from 'ant-design-vue';

import Basic from './Basic.vue';
const router = useRouter();
function created(code: string) {
  router.replace({ name: 'SchemeDetail', params: { code } });
}
</script>
<template>
  <Page title="新建方案">
    <template #extra>
      <Button @click="router.push({ name: 'SchemeList' })"> 返回方案库 </Button>
    </template>
    <Card><Basic @created="created" /></Card>
  </Page>
</template>
