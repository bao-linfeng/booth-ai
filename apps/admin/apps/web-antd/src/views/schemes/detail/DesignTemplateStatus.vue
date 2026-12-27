<script setup lang="ts">
import type { SchemeListRow } from '#/api/core/schemes';

import { onUnmounted, ref } from 'vue';

import { useAccess } from '@vben/access';

import { Alert, Button, message, Modal } from 'ant-design-vue';

import { confirmDesignTemplateApi } from '#/api/core/schemes';

const props = defineProps<{
  code: string;
  disabled: boolean;
  info: NonNullable<SchemeListRow['designTemplate']>;
}>();
const emit = defineEmits<{ refresh: [] }>();
const { hasAccessByCodes } = useAccess();
const saving = ref(false);
const explanations = {
  confirmed: '模板已确认。方案可选时，参展商可基于此模板创建新设计。',
  incompatible: '模板暂不可用，请核对方案尺寸、产品体系和编辑器版本。',
  pending:
    '方案关键信息已变更，已暂停创建新设计。请核对模板与当前方案是否一致。',
};
function canConfirm() {
  return (
    props.info.status === 'pending' &&
    hasAccessByCodes(['schemes.read']) &&
    hasAccessByCodes(['design-records.detail']) &&
    hasAccessByCodes(['schemes.promote-from-design'])
  );
}
let dialog: ReturnType<typeof Modal.confirm> | undefined;
onUnmounted(() => dialog?.destroy());
function confirmTemplate() {
  const { code, info } = props;
  dialog = Modal.confirm({
    title: '重新确认设计模板',
    content: `确认模板 v${info.revision} 与方案 ${code}（版本 ${info.schemeRevision}）一致，且授权允许参展商继续编辑？方案可选时将恢复创建新设计。`,
    okText: '确认',
    cancelText: '取消',
    async onOk() {
      if (
        props.disabled ||
        saving.value ||
        !canConfirm() ||
        props.info !== info
      )
        return;
      saving.value = true;
      try {
        await confirmDesignTemplateApi(code, {
          expectedSchemeRevision: info.schemeRevision,
          expectedTemplateRevision: info.revision,
        });
        message.success('设计模板已确认');
      } catch {
        // 请求层已提示，刷新以展示最新版本和状态。
      } finally {
        saving.value = false;
        emit('refresh');
      }
    },
  });
}
</script>

<template>
  <Alert
    class="mb-4"
    :type="info.status === 'confirmed' ? 'success' : 'warning'"
    :message="explanations[info.status]"
    show-icon
  >
    <template #action>
      <Button
        v-if="canConfirm()"
        :disabled="disabled"
        :loading="saving"
        size="small"
        @click="confirmTemplate"
      >
        重新确认模板
      </Button>
    </template>
  </Alert>
</template>
