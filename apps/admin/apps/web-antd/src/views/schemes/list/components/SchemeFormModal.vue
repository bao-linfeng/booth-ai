<script setup lang="ts">
import type { SchemeRecord } from '#/api/core/schemes';

import { ref, shallowRef } from 'vue';

import { useVbenModal } from '@vben/common-ui';

import { message } from 'ant-design-vue';

import { getSchemeDetailApi } from '#/api/core/schemes';

import Basic from '../../detail/Basic.vue';

const emit = defineEmits<{ reload: []; created: [code: string] }>();
const editor = ref<InstanceType<typeof Basic>>();
const detail = shallowRef<SchemeRecord>();
const ready = ref(false);
let sequence = 0;
const [Modal, modalApi] = useVbenModal({
  footer: false,
  onBeforeClose: () => editor.value?.canLeave(),
  onOpenChange(open) {
    if (!open) {
      sequence++;
      ready.value = false;
    }
  },
});
async function open(row?: SchemeRecord) {
  const request = ++sequence;
  detail.value = undefined;
  ready.value = false;
  modalApi
    .setState({ title: row ? '快捷编辑' : '新建方案', loading: !!row })
    .open();
  try {
    const result = row ? await getSchemeDetailApi(row.code) : undefined;
    if (request !== sequence) return;
    detail.value = result;
    ready.value = true;
  } catch {
    if (request !== sequence) return;
    message.error('获取方案详情失败');
    await modalApi.close();
  } finally {
    if (request === sequence) modalApi.setState({ loading: false });
  }
}
async function saved(code?: string) {
  await modalApi.close();
  if (code) emit('created', code);
  else emit('reload');
}
defineExpose({ open });
</script>
<template>
  <Modal class="w-200">
    <Basic
      v-if="ready"
      ref="editor"
      :scheme="detail"
      @refresh="saved()"
      @created="saved"
    />
  </Modal>
</template>
